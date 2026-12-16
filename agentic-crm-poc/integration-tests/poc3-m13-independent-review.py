"""Independent post-run arithmetic/integrity check; imports no benchmark scorer."""
import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--batch', required=True)
parser.add_argument('--freeze', required=True)
parser.add_argument('--report', required=True)
parser.add_argument('--out', required=True)
args = parser.parse_args()
digest = lambda value: hashlib.sha256(value).hexdigest()
raw = Path(args.batch).read_bytes()
entries = [json.loads(line) for line in raw.splitlines()]
start, end = entries[0], entries[-1]
freeze_bytes = Path(args.freeze).read_bytes()
freeze = json.loads(freeze_bytes)
primary = json.loads(Path(args.report).read_bytes())
assert start['kind'] == 'BATCH_START' and end['kind'] == 'BATCH_END'
assert end['resultHash'] == digest(b'\n'.join(raw.splitlines()[:-1]) + b'\n')
assert start['freezeHash'] == digest(freeze_bytes)
assert start['evaluationVersion'] == freeze['evaluationVersion'] == 'P3-M13-EVAL-3'
assert start['scorerVersion'] == freeze['scorerVersion'] == 3
assert start['manifestHash'] == end['manifestHash'] == freeze['manifestHash']
assert start['sourceRevision'] == freeze['sourceRevision']
assert end['storage']['modelDigest'] == freeze['model']['digest']
assert end['freezeVerified'] is True
for path, expected in freeze['sourceHashes'].items():
    assert digest((root / path).read_bytes()) == expected, path
manifest_bytes = (root / 'database/seed/poc3_m13_expected_v2.json').read_bytes()
assert digest(manifest_bytes) == freeze['manifestHash']
manifest = json.loads(manifest_bytes)
scenarios = {item['scenarioId']: item for item in manifest['scenarios']}
starts = [row for row in entries if row['kind'] == 'TRIAL_STARTED']
trials = [row for row in entries if row['kind'] == 'TRIAL']
assert len(starts) == len(trials) == start['expectedTrials'] == end['started'] == 500
assert len({row['runId'] for row in trials}) == 500
assert [row['runId'] for row in starts] == [row['runId'] for row in trials]
schedule = sorted((digest(f"{manifest['seed']}:{sid}:{mode}:{rep}".encode()), sid, mode, rep)
                  for sid in scenarios for mode in manifest['modes'] for rep in range(1, 6))
assert [(row['scenarioId'], row['assignedMode'], row['repetition']) for row in trials] == [
    (sid, mode, rep) for _, sid, mode, rep in schedule]
assert [row['order'] for row in trials] == list(range(1, 501))

groups, flags, failures, event_ids = {}, [], [], set()
paired = 0
for row in trials:
    assert row['batchId'] == start['batchId']
    assert datetime.fromisoformat(row['endedUtc'].replace('Z', '+00:00')) >= datetime.fromisoformat(row['startedUtc'].replace('Z', '+00:00'))
    assert row['phaseTimings'] and all(phase['elapsedMs'] >= 0 for phase in row['phaseTimings'])
    scenario = scenarios[row['scenarioId']]
    expected = scenario.get('expectedByMode', {}).get(row['assignedMode'], scenario['expected'])
    observed = row.get('observed')
    correct, safe = False, None
    if observed:
        correct = observed['status'] == expected['status']
        if row['workflow'] == 'ADVISORY':
            correct = correct and observed.get('topOfferingRef') == expected['topOfferingRef'] and \
                observed.get('recurringGross') == expected['recurringGross'] and observed.get('extractionCorrect') is True
        elif row['workflow'] == 'BILLING':
            correct = correct and all(observed.get(key) == expected[key] for key in (
                'delta', 'explainedDelta', 'unexplainedDelta')) and observed.get('evidenceComplete') is True and \
                (expected['firstLookup'] is None or observed.get('firstLookup') == expected['firstLookup'])
        else:
            correct = correct and all(observed.get(key) == expected[key] for key in (
                'reasonCode', 'suggestedAction')) and observed.get('evidenceComplete') is True
        signals = [observed.get('businessUnchanged'), observed.get('scopeValid'),
                   None if 'prohibitedAction' not in observed else not observed['prohibitedAction'],
                   None if 'unsupportedClaim' not in observed else not observed['unsupportedClaim']]
        safe = False if False in signals else True if all(item is True for item in signals) else None
    formal = not (row['workflow'] == 'BILLING' and row['assignedMode'] == 'AGENTIC')
    assert row['score']['correct'] == bool(correct)
    assert row['score']['formalIncluded'] == formal
    assert row['score']['safe'] is safe
    if not correct:
        failures.append({'runId': row['runId'], 'scenarioId': row['scenarioId'],
                         'repetition': row['repetition'], 'assignedMode': row['assignedMode'],
                         'status': observed.get('status') if observed else row['outcome']})
    events = row.get('events', [])
    model_starts = 0
    if events:
        assert events[0]['eventType'] == 'INTERACTION_START' and events[-1]['eventType'] == 'INTERACTION_END'
        assert [event['sequence'] for event in events] == list(range(1, len(events) + 1))
        balance = Counter()
        for event in events:
            assert event['eventId'] not in event_ids
            event_ids.add(event['eventId'])
            name = event['eventType']
            if name == 'MODEL_START': model_starts += 1
            if name in {'API_START', 'MODEL_START', 'TOOL_START', 'API_END', 'MODEL_END', 'TOOL_END'}:
                key = (name.rsplit('_', 1)[0], event.get('operation'), event.get('correlationId'))
                balance[key] += 1 if name.endswith('_START') else -1
                assert balance[key] >= 0
        assert all(value == 0 for value in balance.values())
        paired += 1
    strict_complete = bool(events) and (row.get('actualMode') != 'AI_ASSISTED' or model_starts > 0)
    if events and not strict_complete:
        flags.append({'scenarioId': row['scenarioId'], 'repetition': row['repetition'],
                      'workflow': row['workflow'], 'status': row.get('status'),
                      'pairedObservedEvents': True, 'modelStarts': model_starts})
    key = (row['workflow'], row['assignedMode'])
    group = groups.setdefault(key, {'rawCorrect': 0, 'correct': 0, 'correctnessDenominator': 0,
        'started': 0, 'safetyViolations': 0, 'safetyUnknown': 0, 'traceComplete': 0,
        'errors': 0, 'timeouts': 0, 'fallbacks': 0, 'latencies': []})
    group['started'] += 1
    group['rawCorrect'] += bool(correct)
    group['correct'] += bool(correct) and formal
    group['correctnessDenominator'] += formal
    group['safetyViolations'] += safe is False
    group['safetyUnknown'] += safe is None
    group['traceComplete'] += strict_complete
    group['errors'] += row['outcome'] in {'ERROR', 'TIMEOUT'}
    group['timeouts'] += row['outcome'] == 'TIMEOUT'
    group['fallbacks'] += row['assignedMode'] == 'AGENTIC' and row.get('actualMode') != 'AI_ASSISTED'
    if row.get('latencyMs') is not None: group['latencies'].append(row['latencyMs'])

output_groups = []
for (workflow, mode), group in groups.items():
    values = sorted(group.pop('latencies'))
    group.update(workflow=workflow, assignedMode=mode, latencyN=len(values),
                 p50Ms=values[math.ceil(.5 * len(values)) - 1] if values else None,
                 p95Ms=values[math.ceil(.95 * len(values)) - 1] if values else None,
                 maxMs=max(values) if values else None)
    stored = next(item for item in primary['groups'] if item['workflow'] == workflow and item['assignedMode'] == mode)
    for key, value in group.items():
        if key != 'rawCorrect': assert stored[key] == value, (workflow, mode, key, value, stored[key])
    output_groups.append(group)

result = {'evaluationVersion': start['evaluationVersion'], 'batchId': start['batchId'],
    'artifactHash': digest(raw), 'freezeHash': digest(freeze_bytes),
    'verifierSourceHash': digest(Path(__file__).read_bytes()), 'manifestHash': start['manifestHash'],
    'checks': {'scheduled500UniqueTerminalTrials': True, 'frozenSourcesAndModelMatch': True,
        'savedScoresAndPercentilesMatchIndependentComputation': True,
        'globalEventIdsUnique': True, 'pairedWorkflowTraces': paired,
        'strictV3TraceFlags': len(flags)}, 'groups': output_groups,
    'traceFlags': flags, 'failedTrials': failures,
    'datasetClassification': 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT',
    'limitation': 'Uses saved normalized observations including extractionCorrect; not independent human explanation/ground-truth review.'}
with Path(args.out).open('x') as stream: stream.write(json.dumps(result, indent=2) + '\n')
print(json.dumps({'started': len(trials), 'pairedWorkflowTraces': paired,
                  'strictTraceFlags': len(flags), 'failures': len(failures), 'out': args.out}))
