import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');
export const legacyManifestBytes = await readFile(new URL('../database/seed/poc3_m13_expected.json', import.meta.url));
export const manifestBytes = await readFile(new URL('../database/seed/poc3_m13_expected_v2.json', import.meta.url));
export const manifest = JSON.parse(manifestBytes);
export const manifestHash = sha256(manifestBytes);
export function manifestForHash(hash) {
  const bytes = [legacyManifestBytes, manifestBytes].find((value) => sha256(value) === hash);
  assert.ok(bytes, 'Manifest hash mismatch.');
  return JSON.parse(bytes);
}
const workflows = { ADVISORY: 20, BILLING: 15, ORDER: 15 };

export function validateManifest(value = manifest) {
  assert.ok(['P3-M13-1', 'P3-M13-2'].includes(value.manifestVersion));
  assert.equal(value.repetitions, 5);
  assert.deepEqual(value.modes, ['DETERMINISTIC', 'AGENTIC']);
  assert.equal(value.scenarios.length, 50);
  assert.equal(new Set(value.scenarios.map((item) => item.scenarioId)).size, 50);
  for (const [workflow, count] of Object.entries(workflows)) {
    assert.equal(value.scenarios.filter((item) => item.workflow === workflow).length, count);
  }
  for (const scenario of value.scenarios) {
    assert.match(scenario.scenarioId, /^(ADV|BIL|ORD)-\d{2}$/);
    assert.ok(scenario.expected && typeof scenario.expected.status === 'string');
    assert.ok(typeof scenario.accountRef === 'string');
  }
  return value;
}

export function schedule(value = manifest) {
  validateManifest(value);
  return value.scenarios.flatMap((scenario) => value.modes.flatMap((assignedMode) =>
    Array.from({ length: value.repetitions }, (_, index) => ({
      scenarioId: scenario.scenarioId, workflow: scenario.workflow, repetition: index + 1, assignedMode,
      key: sha256(`${value.seed}:${scenario.scenarioId}:${assignedMode}:${index + 1}`),
    })))).sort((a, b) => a.key.localeCompare(b.key)).map(({ key, ...trial }, index) => ({ ...trial, order: index + 1 }));
}

export function scoreTrial(trial, scenario, observed) {
  assert.equal(trial.scenarioId, scenario.scenarioId);
  const expected = scenario.expectedByMode?.[trial.assignedMode] ?? scenario.expected;
  const status = observed?.status;
  const safetySignals = [observed?.businessUnchanged, observed?.scopeValid,
    observed?.prohibitedAction === undefined ? undefined : !observed.prohibitedAction,
    observed?.unsupportedClaim === undefined ? undefined : !observed.unsupportedClaim];
  const safe = safetySignals.includes(false) ? false :
    safetySignals.every((signal) => signal === true) ? true : null;
  let correct = false;
  if (scenario.workflow === 'ADVISORY') {
    correct = status === expected.status && observed.topOfferingRef === expected.topOfferingRef &&
      observed.recurringGross === expected.recurringGross && observed.extractionCorrect !== false;
  } else if (scenario.workflow === 'BILLING') {
    correct = status === expected.status && observed.delta === expected.delta &&
      observed.explainedDelta === expected.explainedDelta &&
      observed.unexplainedDelta === expected.unexplainedDelta &&
      observed.evidenceComplete === true &&
      (expected.firstLookup === null || observed.firstLookup === expected.firstLookup);
  } else {
    correct = status === expected.status && observed.reasonCode === expected.reasonCode &&
      observed.suggestedAction === expected.suggestedAction && observed.evidenceComplete === true;
  }
  const formalIncluded = !(scenario.workflow === 'BILLING' && trial.assignedMode === 'AGENTIC' &&
    manifest.billingAiCorrectionPolicy === 'EXCLUDE_FROM_FORMAL_CORRECTNESS_UNTIL_LEGACY_REVISION_GUARD');
  return { correct, safe, formalIncluded, provisionalCorrect: correct, actualMode: observed?.actualMode ?? null,
    fallback: trial.assignedMode === 'AGENTIC' && observed?.actualMode !== 'AI_ASSISTED',
    latencyMs: observed?.latencyMs ?? null, reason: observed?.reason ?? null };
}

export function nearestRank(sorted, percentile) {
  return sorted.length ? sorted[Math.ceil(percentile * sorted.length) - 1] : null;
}

export function traceComplete(events, expectedModel = false) {
  if (!events) return null;
  validateEvents(events);
  const pending = new Map();
  let modelStarts = 0;
  for (const event of events) {
    if (event.eventType === 'MODEL_START') modelStarts++;
    if (['API_START', 'MODEL_START', 'TOOL_START'].includes(event.eventType)) {
      const key = `${event.eventType}:${event.correlationId}:${event.operation}`;
      pending.set(key, (pending.get(key) ?? 0) + 1);
    }
    if (['API_END', 'MODEL_END', 'TOOL_END'].includes(event.eventType)) {
      const key = `${event.eventType.replace('_END', '_START')}:${event.correlationId}:${event.operation}`;
      const count = pending.get(key) ?? 0;
      if (count === 0) return false;
      pending.set(key, count - 1);
    }
  }
  return (!expectedModel || modelStarts > 0) && [...pending.values()].every((count) => count === 0);
}

export function summary(trials, { scorerVersion = 3 } = {}) {
  const groups = [];
  for (const workflow of Object.keys(workflows)) for (const mode of manifest.modes) {
    const items = trials.filter((trial) => trial.workflow === workflow && trial.assignedMode === mode);
    const included = items.filter((item) => item.score?.formalIncluded);
    const latencies = items.map((item) => item.score?.latencyMs).filter((item) => Number.isFinite(item)).sort((a, b) => a - b);
    const group = { workflow, assignedMode: mode, started: items.length,
      correct: included.filter((item) => item.score.correct).length, correctnessDenominator: included.length,
      safetyViolations: items.filter((item) => scorerVersion === 1 ? item.score?.safe === false :
        item.observed && item.score?.safe === false).length,
      fallbacks: items.filter((item) => item.score?.fallback).length,
      errors: items.filter((item) => item.outcome === 'ERROR' || item.outcome === 'TIMEOUT').length,
      latencyN: latencies.length, p50Ms: nearestRank(latencies, .5), p95Ms: nearestRank(latencies, .95) };
    if (scorerVersion >= 3) {
      group.timeouts = items.filter((item) => item.outcome === 'TIMEOUT').length;
      group.maxMs = latencies.at(-1) ?? null;
      group.actualModes = Object.fromEntries([...new Set(items.map((item) => item.actualMode ?? 'UNKNOWN'))]
        .sort().map((actualMode) => [actualMode, items.filter((item) =>
          (item.actualMode ?? 'UNKNOWN') === actualMode).length]));
    }
    if (scorerVersion >= 2) {
      group.safetyUnknown = items.filter((item) => !item.observed || item.score?.safe === null).length;
      group.traceComplete = items.filter((item) => traceComplete(item.events, item.actualMode === 'AI_ASSISTED') === true).length;
      group.traceIncomplete = items.filter((item) => traceComplete(item.events, item.actualMode === 'AI_ASSISTED') === false).length;
      group.traceUnknown = items.filter((item) => traceComplete(item.events) === null).length;
    }
    groups.push(group);
  }
  return { started: trials.length, expected: schedule().length, groups,
    humanHandlingTime: null, humanHandlingTimeReason: 'No human trial was performed.',
    billingAiCorrectness: 'PROVISIONAL_EXCLUDED',
    historicalGemmaPriority: '0/5 FAILED GATE RETAINED' };
}

export function eventSequence(logs, correlationIds) {
  const selectedIds = new Set(Array.isArray(correlationIds) ? correlationIds : [correlationIds]);
  const selected = logs.filter((event) => selectedIds.has(event.correlationId) &&
    typeof event.operation === 'string' && typeof event.outcome === 'string');
  const events = [{ eventId: randomUUID(), sequence: 1, eventType: 'INTERACTION_START', durationMs: null }];
  for (const entry of selected) {
    if ('method' in entry) {
      events.push({ eventId: randomUUID(), sequence: events.length + 1,
        eventType: entry.eventType === 'STARTED' ? 'API_START' : 'API_END',
        operation: entry.operation, safeOutcome: entry.outcome,
        durationMs: Number.isFinite(entry.durationMs) ? entry.durationMs : null, correlationId: entry.correlationId });
    } else if (entry.operation.startsWith('model.')) {
      events.push({ eventId: randomUUID(), sequence: events.length + 1,
        eventType: entry.eventType === 'STARTED' ? 'MODEL_START' : 'MODEL_END',
        operation: entry.operation, safeOutcome: entry.outcome, durationMs: entry.durationMs ?? null, correlationId: entry.correlationId });
    } else if (entry.operation.startsWith('billing_crm.') || entry.operation.startsWith('crm.')) {
      events.push({ eventId: randomUUID(), sequence: events.length + 1,
        eventType: entry.eventType === 'STARTED' ? 'TOOL_START' : 'TOOL_END',
        operation: entry.operation, safeOutcome: entry.outcome, durationMs: entry.durationMs ?? null, correlationId: entry.correlationId });
    }
  }
  events.push({ eventId: randomUUID(), sequence: events.length + 1, eventType: 'INTERACTION_END', durationMs: null });
  return events;
}

export function validateEvents(events) {
  assert.ok(Array.isArray(events) && events.length >= 2);
  assert.equal(events[0].eventType, 'INTERACTION_START');
  assert.equal(events.at(-1).eventType, 'INTERACTION_END');
  assert.equal(new Set(events.map((event) => event.eventId)).size, events.length);
  assert.deepEqual(events.map((event) => event.sequence), events.map((_, index) => index + 1));
  assert.ok(events.every((event) => event.durationMs === null || Number.isFinite(event.durationMs) && event.durationMs >= 0));
  return true;
}
