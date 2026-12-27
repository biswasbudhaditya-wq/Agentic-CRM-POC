import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { evaluationMetadata, manifestHash, scoreTrial, manifest, sha256, summary, trialTraceComplete } from './poc3-m13-evaluator.mjs';
import { recompute, reportingV4 } from './poc3-m13-report.mjs';

const original = await readFile(new URL('./evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl', import.meta.url), 'utf8');
const records = original.trim().split('\n').map(JSON.parse);
const trials = records.filter((entry) => entry.kind === 'TRIAL');
const ai = (id) => structuredClone(trials.find((trial) => trial.scenarioId === id && trial.assignedMode === 'AGENTIC'));
function removeEvents(trial, predicate) {
  trial.events = trial.events.filter((event) => !predicate(event)).map((event, index) => ({ ...event, sequence: index + 1 }));
  return trial;
}

test('v4 recognizes only documented, fully observed no-model billing exits', () => {
  const exits = trials.filter((trial) => ['BIL-07', 'BIL-08', 'BIL-09', 'BIL-10'].includes(trial.scenarioId) && trial.assignedMode === 'AGENTIC');
  assert.equal(exits.length, 20);
  for (const trial of exits) {
    assert.equal(trialTraceComplete(trial, 3), false);
    assert.equal(trialTraceComplete(trial), true);
  }
  assert.equal(trialTraceComplete({ ...ai('BIL-09'), observed: { ...ai('BIL-09').observed, reason: 'MODEL_UNAVAILABLE' } }), false);
  assert.equal(trialTraceComplete({ ...ai('BIL-07'), observed: { ...ai('BIL-07').observed, delta: '120.00' } }), false);
});

test('missing, duplicate, unpaired and uncorrelated events remain incomplete', () => {
  for (const id of ['BIL-07', 'BIL-08', 'BIL-09', 'BIL-10']) {
    const original = ai(id);
    for (const event of original.events) assert.equal(trialTraceComplete(removeEvents(ai(id), (item) => item.eventId === event.eventId)), false);
    for (const operation of ['billing_crm.comparison', 'billing_crm.accounts', 'billing_investigation'])
      assert.equal(trialTraceComplete(removeEvents(ai(id), (event) => event.operation === operation)), false);
  }
  assert.equal(trialTraceComplete(removeEvents(ai('BIL-01'), (event) => event.eventType.startsWith('MODEL_'))), false);
  assert.equal(trialTraceComplete(removeEvents(ai('BIL-01'), (event) => event.eventType === 'MODEL_END')), false);
  const duplicate = ai('BIL-07'); duplicate.events[2].eventId = duplicate.events[1].eventId;
  assert.equal(trialTraceComplete(duplicate), false);
  const uncorrelated = ai('BIL-01');
  for (const event of uncorrelated.events.filter((event) => event.eventType.startsWith('MODEL_'))) event.correlationId = 'other-request';
  assert.equal(trialTraceComplete(uncorrelated), false);
  const extraCorrelation = ai('BIL-07'); extraCorrelation.correlationIds.push('lost-api-pair');
  assert.equal(trialTraceComplete(extraCorrelation), false);
  const missingCorrelation = ai('BIL-07'); delete missingCorrelation.correlationIds;
  assert.equal(trialTraceComplete(missingCorrelation), false);
  const hiddenInference = ai('BIL-01'); hiddenInference.assignedMode = 'DETERMINISTIC';
  assert.equal(trialTraceComplete(hiddenInference), false);
  const lateModel = ai('BIL-01');
  const modelEvents = lateModel.events.filter((event) => event.eventType.startsWith('MODEL_'));
  lateModel.events = lateModel.events.filter((event) => !event.eventType.startsWith('MODEL_'));
  lateModel.events.splice(-1, 0, ...modelEvents);
  lateModel.events = lateModel.events.map((event, index) => ({ ...event, sequence: index + 1 }));
  assert.equal(trialTraceComplete(lateModel), false);
  assert.equal(trialTraceComplete({ ...ai('BIL-07'), events: undefined }), null);
});

test('metadata never infers holdout from full mode or a legacy developmentSet boolean', () => {
  for (const mode of ['panel', 'advisory', 'billing', 'trace', 'smoke']) for (const developmentSet of [true, false, undefined]) {
    const metadata = evaluationMetadata({ mode, manifestHash, developmentSet });
    assert.equal(metadata.datasetClassification, 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT');
    assert.equal(metadata.isHoldout, false);
    assert.equal(metadata.panelScope, mode === 'panel' ? 'FULL_PANEL' : 'TARGETED_SUBSET');
    assert.ok(!('developmentSet' in metadata));
  }
  assert.throws(() => evaluationMetadata({ mode: 'panel', manifestHash: '0'.repeat(64) }), /Manifest hash mismatch/);
});

test('EVAL-3 remains 480/500 under frozen policy; derived v4 reports 500/500 with identical outcomes', () => {
  const old = recompute(original), revised = reportingV4(original);
  assert.equal(old.groups.reduce((sum, item) => sum + item.traceComplete, 0), 480);
  assert.equal(revised.groups.reduce((sum, item) => sum + item.traceComplete, 0), 500);
  assert.equal(revised.sourceArtifactHash, sha256(original));
  assert.equal(revised.historicalDevelopmentSetFlag, false);
  assert.equal(revised.datasetClassification, 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT');
  assert.equal(revised.reportingVersion, 4);
  assert.equal(revised.newTrialExecution, false);
  for (let index = 0; index < old.groups.length; index++) for (const key of [
    'started', 'correct', 'correctnessDenominator', 'errors', 'timeouts', 'fallbacks', 'p50Ms', 'p95Ms', 'safetyViolations', 'safetyUnknown'])
    assert.deepEqual(revised.groups[index][key], old.groups[index][key]);
});

test('new v4 batches validate explicit metadata and reject contradictory holdout labels', () => {
  const trial = structuredClone(trials.find((item) => item.workflow === 'ADVISORY' && item.assignedMode === 'DETERMINISTIC'));
  const scenario = manifest.scenarios.find((item) => item.scenarioId === trial.scenarioId);
  trial.score = scoreTrial(trial, scenario, trial.observed);
  const metadata = evaluationMetadata({ mode: 'smoke', manifestHash });
  function batch(badMetadata = false) {
    const rows = [{ kind: 'BATCH_START', batchId: trial.batchId, mode: 'smoke', scorerVersion: 4, manifestHash,
      expectedTrials: 1, ...metadata, ...(badMetadata ? { isHoldout: true } : {}) },
    { kind: 'TRIAL_STARTED', runId: trial.runId }, trial];
    const prefix = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
    return prefix + JSON.stringify({ kind: 'BATCH_END', manifestHash, resultHash: sha256(prefix),
      ...summary([trial], { scorerVersion: 4 }), ...metadata }) + '\n';
  }
  assert.equal(recompute(batch()).isHoldout, false);
  assert.throws(() => recompute(batch(true)), /metadata mismatch/);
});

test('historical missing-observation smoke and aborted batches cannot become valid exports', async () => {
  for (const file of ['poc3-m13-smoke-2026-12-15T121637674Z.jsonl', 'poc3-m13-panel-2026-12-15T122038046Z.jsonl']) {
    const text = await readFile(new URL('./evidence/' + file, import.meta.url), 'utf8');
    assert.throws(() => reportingV4(text));
  }
});
