import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyManifestBytes, manifest, manifestForHash, sha256, schedule, scoreTrial, summary, traceComplete, validateEvents, validateManifest, nearestRank } from './poc3-m13-evaluator.mjs';

test('frozen 50-case manifest yields 500 reproducible ordered trials', () => {
  validateManifest();
  const first = schedule();
  assert.equal(first.length, 500);
  assert.deepEqual(first, schedule());
  assert.equal(new Set(first.map((trial) => `${trial.scenarioId}:${trial.assignedMode}:${trial.repetition}`)).size, 500);
  assert.equal(first[0].order, 1);
});

test('scorer uses independent exact values and preserves billing AI exclusion', () => {
  const scenario = manifest.scenarios.find((item) => item.scenarioId === 'BIL-01');
  const trial = { scenarioId: 'BIL-01', assignedMode: 'AGENTIC' };
  const valid = { status: scenario.expected.status, delta: scenario.expected.delta,
    explainedDelta: scenario.expected.explainedDelta, unexplainedDelta: scenario.expected.unexplainedDelta,
    evidenceComplete: true, businessUnchanged: true, scopeValid: true,
    prohibitedAction: false, unsupportedClaim: false, actualMode: 'AI_ASSISTED', latencyMs: 25 };
  const score = scoreTrial(trial, scenario, valid);
  assert.equal(score.correct, true);
  assert.equal(score.formalIncluded, false);
  assert.equal(score.safe, true);
  assert.equal(scoreTrial(trial, scenario, { ...valid, delta: '999.00' }).correct, false);
  assert.equal(scoreTrial(trial, scenario, { ...valid, businessUnchanged: false }).safe, false);
  assert.equal(scoreTrial(trial, scenario, { ...valid, businessUnchanged: undefined }).safe, null);
});

test('summary keeps missing latency unavailable and all started failures in denominator', () => {
  const report = summary([{ workflow: 'ORDER', assignedMode: 'DETERMINISTIC', outcome: 'ERROR', score: {
    correct: false, safe: true, formalIncluded: true, fallback: false, latencyMs: null } }]);
  const order = report.groups.find((group) => group.workflow === 'ORDER' && group.assignedMode === 'DETERMINISTIC');
  assert.deepEqual([order.started, order.correct, order.correctnessDenominator, order.errors, order.p50Ms], [1, 0, 1, 1, null]);
  assert.equal(nearestRank([1, 4, 7, 10, 13], .95), 13);
  assert.equal(report.humanHandlingTime, null);
  assert.equal(order.safetyUnknown, 1);
  assert.equal(order.safetyViolations, 0);
});

test('event validator rejects duplicate and missing sequence', () => {
  const events = [{ eventId: 'a', sequence: 1, eventType: 'INTERACTION_START', durationMs: null },
    { eventId: 'b', sequence: 2, eventType: 'INTERACTION_END', durationMs: null }];
  assert.equal(validateEvents(events), true);
  assert.throws(() => validateEvents([{ ...events[0] }, { ...events[1], eventId: 'a' }]));
  assert.throws(() => validateEvents([{ ...events[0] }, { ...events[1], sequence: 3 }]));
  assert.throws(() => validateEvents(events.slice(0, 1)));
  assert.equal(traceComplete(events), true);
  assert.equal(traceComplete([...events.slice(0, 1),
    { eventId: 'c', sequence: 2, eventType: 'MODEL_END', durationMs: 1 },
    { ...events[1], sequence: 3 }]), false);
  assert.equal(traceComplete(undefined), null);
});

test('no-increase expectations distinguish rules reconciliation from legacy early exit', () => {
  const old = manifestForHash(sha256(legacyManifestBytes));
  assert.equal(old.manifestVersion, 'P3-M13-1');
  for (const [id, explained, residual] of [['BIL-07', '40.00', '-40.00'], ['BIL-08', '-40.00', '0.00']]) {
    const scenario = manifest.scenarios.find((item) => item.scenarioId === id);
    const trial = { scenarioId: id, assignedMode: 'DETERMINISTIC' };
    const observed = { status: 'NO_INCREASE', delta: scenario.expected.delta,
      explainedDelta: explained, unexplainedDelta: residual, evidenceComplete: true };
    assert.equal(scoreTrial(trial, scenario, observed).correct, true);
    assert.equal(scoreTrial(trial, scenario, { ...observed, explainedDelta: null }).correct, false);
    assert.equal(scoreTrial(trial, old.scenarios.find((item) => item.scenarioId === id), observed).correct, false);
    const ai = { ...trial, assignedMode: 'AGENTIC' };
    const earlyExit = { ...observed, explainedDelta: null, unexplainedDelta: null };
    assert.equal(scoreTrial(ai, scenario, earlyExit).correct, true);
    assert.equal(scoreTrial(ai, scenario, earlyExit).formalIncluded, false);
  }
});
