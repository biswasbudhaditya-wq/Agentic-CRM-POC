import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluationMetadata, manifestForHash, scoreTrial, sha256, summary, validateEvents } from './poc3-m13-evaluator.mjs';

const reportingSourceHashes = Object.fromEntries(await Promise.all(
  ['poc3-m13-report.mjs', 'poc3-m13-evaluator.mjs'].map(async (name) =>
    [name, sha256(await readFile(new URL(name, import.meta.url)))])));

export function recompute(text) {
  assert.ok(!/"(?:prompt|customerRef|accountId|billingToken|password)"\s*:/.test(text),
    'The evaluation artifact contains a prohibited payload key.');
  const lines = text.trim().split('\n');
  const entries = lines.map((line) => JSON.parse(line));
  const start = entries[0], end = entries.at(-1);
  assert.equal(start.kind, 'BATCH_START');
  const manifest = manifestForHash(start.manifestHash);
  const manifestHash = start.manifestHash;
  assert.equal(end.kind, 'BATCH_END');
  assert.equal(end.manifestHash, manifestHash);
  assert.equal(end.resultHash, sha256(lines.slice(0, -1).join('\n') + '\n'));
  const started = entries.filter((entry) => entry.kind === 'TRIAL_STARTED');
  const trials = entries.filter((entry) => entry.kind === 'TRIAL');
  assert.equal(started.length, start.expectedTrials, 'Incomplete batch.');
  assert.equal(trials.length, started.length, 'Started trial without a terminal result.');
  assert.equal(new Set(started.map((entry) => entry.runId)).size, started.length);
  assert.equal(new Set(trials.map((entry) => entry.runId)).size, trials.length);
  const byId = new Map(manifest.scenarios.map((item) => [item.scenarioId, item]));
  for (let index = 0; index < trials.length; index++) {
    const trial = trials[index];
    assert.equal(trial.runId, started[index].runId);
    assert.equal(trial.batchId, start.batchId);
    const scenario = byId.get(trial.scenarioId);
    assert.ok(scenario);
    if (trial.observed) {
      const expected = scoreTrial(trial, scenario, trial.observed);
      assert.deepEqual(trial.score, expected, `Score drift for ${trial.scenarioId}.`);
      assert.equal(trial.outcome, expected.correct ? 'CORRECT' : 'INCORRECT');
      validateEvents(trial.events);
    } else {
      assert.ok(['ERROR', 'TIMEOUT'].includes(trial.outcome));
      assert.equal(trial.score.correct, false);
    }
  }
  const report = summary(trials, { scorerVersion: start.scorerVersion ?? 1 });
  assert.equal(end.started, report.started);
  assert.deepEqual(end.groups, report.groups);
  assert.equal(end.humanHandlingTime, null);
  const metadata = evaluationMetadata(start);
  if (start.scorerVersion >= 4) for (const [key, value] of Object.entries(metadata)) {
    assert.deepEqual(start[key], value, `Start metadata mismatch: ${key}`);
    assert.deepEqual(end[key], value, `End metadata mismatch: ${key}`);
  }
  return { ...report, expected: start.expectedTrials, batchId: start.batchId, mode: start.mode, manifestHash, ...metadata };
}

export function reportingV4(text) {
  const original = recompute(text);
  const entries = text.trim().split('\n').map((line) => JSON.parse(line));
  const start = entries[0], trials = entries.filter((entry) => entry.kind === 'TRIAL');
  const revised = summary(trials, { scorerVersion: 4 });
  const allowed = new Set(['traceComplete', 'traceIncomplete', 'traceUnknown']);
  if ((start.scorerVersion ?? 1) === 1) allowed.add('safetyViolations'); // Previously approved safety-unknown correction.
  for (let index = 0; index < original.groups.length; index++) {
    for (const [key, value] of Object.entries(original.groups[index])) if (!allowed.has(key))
      assert.deepEqual(revised.groups[index][key], value, `Unexpected metric change: ${key}`);
  }
  return { ...revised, expected: original.expected, batchId: original.batchId, mode: original.mode,
    manifestHash: original.manifestHash, ...evaluationMetadata(start), reportingVersion: 4,
    historicalScorerVersion: start.scorerVersion ?? 1, sourceArtifactHash: sha256(text), reportingSourceHashes,
    sourceFreezeHash: start.freezeHash ?? null, historicalDevelopmentSetFlag: start.developmentSet ?? null,
    historicalTraceSummary: original.groups.map(({ workflow, assignedMode, traceComplete, traceIncomplete, traceUnknown }) =>
      ({ workflow, assignedMode, traceComplete, traceIncomplete, traceUnknown })),
    correctnessPolicyChanged: false, newTrialExecution: false,
    note: 'Derived reporting view: corrected trace policy and explicit development dataset metadata. Original batch and failed outcomes preserved.' };
}

export function amendedSafetyReport(text) {
  const verified = recompute(text);
  const trials = text.trim().split('\n').map((line) => JSON.parse(line)).filter((entry) => entry.kind === 'TRIAL');
  return { ...summary(trials), expected: verified.expected, batchId: verified.batchId, mode: verified.mode,
    manifestHash: verified.manifestHash,
    ...evaluationMetadata({ mode: verified.mode, manifestHash: verified.manifestHash }),
    sourceArtifactHash: sha256(text), amendment: 'V3_SAFETY_UNKNOWN_TRACE_AND_MODE_BREAKDOWN',
    note: 'Derived from the immutable V1 observations. No trial was rerun or rescored for correctness.' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  assert.ok(process.argv.length === 3 ||
    process.argv.length === 4 && ['--amend-safety', '--reporting-v4'].includes(process.argv[2]),
  'Supply one saved M13 JSONL batch, optionally with --amend-safety or --reporting-v4.');
  const report = process.argv[2] === '--amend-safety' ?
    amendedSafetyReport(await readFile(process.argv[3], 'utf8')) :
    process.argv[2] === '--reporting-v4' ? reportingV4(await readFile(process.argv[3], 'utf8')) :
    recompute(await readFile(process.argv[2], 'utf8'));
  console.log(JSON.stringify(report, null, 2));
}
