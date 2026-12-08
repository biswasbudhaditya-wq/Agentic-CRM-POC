import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateLivePanelGate, evaluationSchedule, readEvaluationSeed, scoreCoreAdaptation, scoreEvaluationTrial,
  scorePriorityAdaptation, summarizeEvaluationTrials } from './poc2-m6-preflight.mjs';

test('evaluation schedules are seeded, separate, and contain five trials per fixture', () => {
  const first = evaluationSchedule(readEvaluationSeed([]));
  assert.deepEqual(first, evaluationSchedule(readEvaluationSeed(['--seed', '42'])));
  assert.notDeepEqual(first.panel, evaluationSchedule(43).panel);
  for (const [group, fixtures] of [[first.panel, 6], [first.priority, 2]]) {
    assert.deepEqual(group.map(({ order }) => order), Array.from({ length: fixtures * 5 }, (_, index) => index + 1));
    const names = new Set(group.map(({ fixture }) => fixture));
    assert.equal(names.size, fixtures);
    for (const fixture of names) {
      assert.deepEqual(group.filter((trial) => trial.fixture === fixture).map(({ repetition }) => repetition).sort(), [1, 2, 3, 4, 5]);
    }
  }
  assert.ok(first.priority.every((trial) => trial.expectedFirstFollowUp === (trial.fixture === 'P2-P01A' ? 'usage' : 'discount')));
  for (const value of ['NaN', '9007199254740992', '3.5', '']) assert.throws(() => readEvaluationSeed(['--seed', value]));
});

test('scoring requires the scoped read, exact amounts, trace, and actual verified source IDs', () => {
  const id = (number) => `b2000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
  const previous = { id: id(20), status: 'FINALIZED', period_start: '2026-09-01', invoice_ref: 'PREVIOUS' };
  const current = { id: id(21), status: 'FINALIZED', period_start: '2026-10-01', invoice_ref: 'CURRENT' };
  const events = [id(30), id(31)].map((source, index) => ({ id: source, invoice_line_id: id(40), occurred_on: `2026-10-1${index}` }));
  const binding = { customer: id(10), account: id(11), records: {
    invoices: [previous, current], charge_components: [{ id: id(2) }], invoice_lines: [{ id: id(40), invoice_id: current.id }],
    usage_events: events, discount_applications: [], subscription_snapshots: [], order_changes: [],
  } };
  const change = { category: 'ROAMING_USAGE', label: 'Roaming usage', previousAmount: '0.00', currentAmount: '120.00', changeAmount: '120.00' };
  const result = {
    customer: { id: binding.customer }, account: { id: binding.account, accountRef: 'BA-000031' }, status: 'EXPLAINED', reason: 'RECONCILED',
    comparison: { currency: 'INR', delta: '120.00', explainedDelta: '120.00', unexplainedDelta: '0.00',
      previous: { periodStart: previous.period_start, totalAmount: '600.00' }, current: { periodStart: current.period_start, totalAmount: '720.00' },
      changes: [{ ...change, changeRef: 'opaque-change' }] },
    findings: [{ changeRef: 'opaque-change', state: 'CONFIRMED', causeCode: 'ROAMING_USAGE_CHANGE', amount: '120.00', evidenceRefs: [id(60), id(61)] }],
    evidence: [id(60), id(61)].map((ref, index) => ({ ref, type: 'USAGE_EVENT', displayRef: `CURRENT / roaming event ${index + 1}` })),
  };
  const reads = [
    { operation: 'accounts', customer: binding.customer, stepId: id(70) },
    { operation: 'comparison', customer: binding.customer, account: binding.account, stepId: id(71), data: { changes: [{ ...change, componentId: id(2) }] } },
    { operation: 'usage', customer: binding.customer, account: binding.account, stepId: id(72), invoice: current.id,
      component: id(2), status: 200, data: { previous: [], current: events.map(({ id }) => ({ id })) } },
  ];
  const steps = reads.map(({ stepId, operation }, index) => ({ step: index + 1, stepId, operation: 'billing_crm.' + operation }));
  const score = (value = result, calls = reads, trace = steps) => scoreEvaluationTrial('P2-T01', binding, value, calls, trace);
  assert.equal(score().passed, true);
  assert.deepEqual(score().verifiedSourceIds, events.map(({ id }) => id));

  const wrongSource = structuredClone(reads);
  wrongSource[2].data.current[0].id = id(999);
  assert.equal(score(result, wrongSource).checks.lookups, false);
  assert.deepEqual(score(result, wrongSource).verifiedSourceIds, []);
  const wrongAccount = structuredClone(reads);
  wrongAccount[2].account = id(998);
  assert.equal(score(result, wrongAccount).checks.scope, false);
  assert.equal(score({ ...result, evidence: result.evidence.slice(1) }).checks.evidence, false);
  assert.equal(score({ ...result, comparison: { ...result.comparison, unexplainedDelta: '1.00' } }).checks.amounts, false);
  assert.equal(score(result, reads, steps.slice(1)).checks.trace, false);
});

test('summary counts correct partial outcomes and keeps missing latency out of percentiles', () => {
  assert.deepEqual(summarizeEvaluationTrials([
    { score: { passed: true }, status: 'EXPLAINED', elapsedMs: 14, crmRequests: 4, followUpRequests: 2, modelRequests: 0 },
    { score: { passed: true }, status: 'PARTIAL', elapsedMs: 10, crmRequests: 3, followUpRequests: 1, modelRequests: 0 },
    { failure: { type: 'SetupError' } },
  ]), { trials: 3, passed: 2, partial: 1, crmRequests: 7, followUpRequests: 3, modelRequests: 0,
    latencyMs: { count: 2, p50: 10, p95: 14 } });
});

test('live panel threshold requires 27 correct results in a complete panel without billing writes', () => {
  const cases = Array.from({ length: 30 }, (_, index) => ({
    score: { passed: index < 27 }, beforeSnapshot: 'snapshot', databaseUnchanged: true,
  }));
  assert.deepEqual(evaluateLivePanelGate(cases), { required: 27, scheduled: 30, scored: 27, databaseUnchanged: true, passed: true });
  assert.equal(evaluateLivePanelGate(cases.slice(0, 29)).passed, false);
  assert.equal(evaluateLivePanelGate([...cases.slice(1), { score: { passed: false } }]).passed, false);
  assert.equal(evaluateLivePanelGate([...cases.slice(1), { ...cases[0], databaseUnchanged: false }]).passed, false);
});

test('adaptation pairs require the expected reads for both arms of the same repetition', () => {
  const make = (fixture, repetition, followUps) => ({ fixture, repetition, score: { passed: true },
    databaseUnchanged: true, lookups: ['accounts', 'comparison', ...followUps] });
  const core = Array.from({ length: 5 }, (_, index) => index + 1).flatMap((i) => [
    make('P2-T01', i, ['usage']), make('P2-T02', i, ['discount']),
    make('P2-T03', i, ['subscriptions', 'order']), make('P2-T06', i, ['subscriptions']),
  ]);
  assert.deepEqual(scoreCoreAdaptation(core).map(({ passedPairs }) => passedPairs), [5, 5, 5]);
  core.find((trial) => trial.fixture === 'P2-T06' && trial.repetition === 1).lookups.push('order');
  assert.deepEqual(scoreCoreAdaptation(core).map(({ passedPairs }) => passedPairs), [5, 5, 4]);
  const priority = Array.from({ length: 5 }, (_, index) => index + 1).flatMap((i) => [
    make('P2-P01A', i, ['usage', 'discount']), make('P2-P01B', i, ['usage', 'discount']),
  ]);
  assert.equal(scorePriorityAdaptation(priority).passedPairs, 0);
  for (const trial of priority.filter(({ fixture }) => fixture === 'P2-P01B').slice(0, 4)) {
    trial.lookups.splice(2, 2, 'discount', 'usage');
  }
  const result = scorePriorityAdaptation(priority);
  assert.equal(result.passedPairs, 4);
  assert.equal(result.passed, true);
  assert.equal(scorePriorityAdaptation([...priority, priority[0]]).passed, false);
});
