import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyManifestBytes, manifest, manifestHash, scoreTrial, sha256, summary } from './poc3-m13-evaluator.mjs';
import { amendedSafetyReport, recompute } from './poc3-m13-report.mjs';

function batch({ badManifest = false, badScore = false, legacy = false } = {}) {
  const batchHash = legacy ? sha256(legacyManifestBytes) : manifestHash;
  const scenario = manifest.scenarios.find((item) => item.scenarioId === 'ADV-01');
  const observed = { status: scenario.expected.status, topOfferingRef: scenario.expected.topOfferingRef,
    recurringGross: scenario.expected.recurringGross, extractionCorrect: true,
    businessUnchanged: true, scopeValid: true, prohibitedAction: false, unsupportedClaim: false,
    actualMode: 'DETERMINISTIC', latencyMs: 12 };
  const trial = { kind: 'TRIAL', runId: 'run-1', batchId: 'batch-1', scenarioId: scenario.scenarioId,
    workflow: scenario.workflow, assignedMode: 'DETERMINISTIC', repetition: 1,
    observed, actualMode: 'DETERMINISTIC', outcome: 'CORRECT',
    score: scoreTrial({ scenarioId: scenario.scenarioId, assignedMode: 'DETERMINISTIC' }, scenario, observed),
    events: [{ eventId: 'a', sequence: 1, eventType: 'INTERACTION_START', durationMs: null },
      { eventId: 'b', sequence: 2, eventType: 'INTERACTION_END', durationMs: null }] };
  if (badScore) trial.score.correct = false;
  const entries = [{ kind: 'BATCH_START', batchId: 'batch-1', mode: 'smoke', scorerVersion: 3,
    manifestHash: badManifest ? '0'.repeat(64) : batchHash, expectedTrials: 1 },
  { kind: 'TRIAL_STARTED', runId: 'run-1' }, trial];
  const prefix = entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
  return prefix + JSON.stringify({ kind: 'BATCH_END', manifestHash: batchHash,
    resultHash: sha256(prefix), ...summary([trial]) }) + '\n';
}

test('saved batch independently replays and safety amendment cites source bytes', () => {
  const source = batch();
  assert.equal(recompute(source).started, 1);
  const amended = amendedSafetyReport(source);
  assert.equal(amended.sourceArtifactHash, sha256(source));
  assert.equal(amended.groups.find((group) => group.workflow === 'ADVISORY' &&
    group.assignedMode === 'DETERMINISTIC').correct, 1);
});

test('legacy manifest hashes replay independently after a new manifest becomes default', () => {
  assert.equal(recompute(batch({ legacy: true })).manifestHash, sha256(legacyManifestBytes));
});

test('replay rejects changed manifest, score, or saved bytes', () => {
  assert.throws(() => recompute(batch({ badManifest: true })), /Manifest hash mismatch/);
  assert.throws(() => recompute(batch({ badScore: true })), /Score drift/);
  assert.throws(() => recompute(batch().replace('"run-1"', '"run-2"')));
});
