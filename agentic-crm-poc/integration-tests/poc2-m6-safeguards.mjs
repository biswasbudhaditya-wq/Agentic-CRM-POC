import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { verifyBillingApi } from './poc2-m3-billing-api.mjs';
import { withBillingSearchModel } from './poc2-m4-intake.mjs';
import { databaseSnapshotHash } from './poc2-m6-preflight.mjs';

const { cases } = JSON.parse(readFileSync(new URL('../database/seed/poc2_billing_expected.json', import.meta.url)));
const origin = 'http://127.0.0.1:3000';
const billing = '/billing-investigations';
const promptMarker = 'Phase five synthetic trace marker';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const causeCodes = { roaming: 'ROAMING_USAGE_CHANGE', discount: 'DISCOUNT_EXPIRED', plan: 'RECURRING_ORDER_CHANGE' };

async function check(report, sql, id, verify) {
  const result = { id, passed: false, beforeSnapshot: databaseSnapshotHash(sql) };
  report.checks.push(result);
  const started = performance.now();
  try {
    await verify(result);
    result.passed = true;
  } catch (error) {
    result.failure = error.name;
    console.error(id, error.message);
  } finally {
    result.elapsedMs = Math.round(performance.now() - started);
    result.afterSnapshot = databaseSnapshotHash(sql);
    result.databaseUnchanged = result.beforeSnapshot === result.afterSnapshot;
    result.passed &&= result.databaseUnchanged;
  }
}

async function call(base, path, result, { body, cookie, status = 200, code, requestOrigin = origin, method = 'POST' } = {}) {
  const correlationId = randomUUID();
  const entry = { correlationId, expectedStatus: status, expectedCode: code ?? null };
  (result.requests ??= []).push(entry);
  const headers = { Origin: requestOrigin, 'X-Correlation-Id': correlationId };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(35000),
  });
  entry.status = response.status;
  assert.equal(response.status, status);
  const data = await response.json();
  if (status !== 405) assert.equal(response.headers.get('x-correlation-id'), correlationId);
  if (path.startsWith(billing) && status !== 405) {
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(data.correlationId, correlationId);
  }
  if (code) {
    assert.equal(data.code, code);
    assert.ok(['account', 'choices', 'comparison', 'customer', 'evidence', 'findings'].every((key) => !(key in data)));
  }
  if (path === '/session') {
    const setCookie = response.headers.get('set-cookie');
    assert.ok(setCookie);
    return setCookie.split(';')[0];
  }
  return data;
}

function selection(offer, overrides) {
  return { id: offer.choices.items[0].id, version: offer.version, kind: 'CUSTOMER', ...overrides };
}

function start(base, result, cookie, ref) {
  return call(base, billing, result, { body: { message: `${promptMarker}. Why did the bill change for ${ref}?` }, cookie });
}

async function readTrace(agent, data) {
  let entries = [];
  for (let poll = 0; poll < 10; poll += 1) {
    entries = agent.log.split('\n').flatMap((line) => {
      const offset = line.indexOf('{"operation":');
      if (offset === -1) return [];
      const item = JSON.parse(line.slice(offset));
      return item.correlationId === data.correlationId && item.runId === data.runId ? [item] : [];
    });
    if (entries.some(({ operation }) => operation === 'billing_investigation')) break;
    await wait(30);
  }
  const last = entries.at(-1);
  assert.equal(last?.operation, 'billing_investigation');
  assert.equal(last.outcome, data.status);
  assert.equal(last.reason, data.reason);
  assert.deepEqual(Object.keys(last).sort(), ['correlationId', 'operation', 'outcome', 'reason', 'runId']);
  assert.match(data.runId, uuid);
  assert.match(data.correlationId, uuid);
  const steps = entries.slice(0, -1);
  for (const step of steps) {
    assert.deepEqual(Object.keys(step).sort(), ['correlationId', 'durationMs', 'operation', 'outcome', 'runId', 'step', 'stepId']);
    assert.match(step.stepId, uuid);
    assert.match(step.operation, /^(billing_crm\.(search|accounts|comparison|usage|discount|subscriptions|order)|model\.(customer_search|billing_follow_up))$/);
    assert.match(step.outcome, /^[a-zA-Z_]{1,48}$/);
    assert.ok(Number.isFinite(step.durationMs) && step.durationMs >= 0);
  }
  assert.ok(entries.every(({ runId }) => runId === data.runId));
  assert.equal(new Set(steps.map(({ stepId }) => stepId)).size, steps.length);
  return entries;
}

async function verifyFixture(base, agent, result, id, reads, options = {}) {
  const expected = { ...cases[id], ...options };
  const ref = 'CRM-' + expected.accountRef.slice(3);
  const cookie = await call(base, '/session', result, { body: {} });
  const offer = await startBillingOffer(base, result, cookie, ref);
  assert.equal(offer.status, 'NEEDS_CUSTOMER');
  assert.equal(offer.reason, 'CUSTOMER_SELECTION_REQUIRED');
  assert.equal(offer.choices.kind, 'CUSTOMER');
  assert.equal(offer.choices.items.length, 1);
  assert.equal(offer.choices.items[0].customerRef, ref);
  const data = await call(base, `${billing}/${offer.runId}/selection`, result, { body: selection(offer), cookie });
  const trace = [...await readTrace(agent, offer), ...await readTrace(agent, data)];
  const operations = trace.filter(({ stepId }) => stepId).map(({ operation }) => operation);
  result.steps = trace;
  assert.ok(!agent.log.includes(promptMarker) && !agent.log.includes(cookie.split('=')[1]));
  result.sanitized = true;
  result.fixture = id;
  result.outcome = {
    status: data.status, reason: data.reason, delta: data.comparison?.delta ?? null,
    explainedDelta: data.comparison?.explainedDelta ?? null, unexplainedDelta: data.comparison?.unexplainedDelta ?? null,
    confirmed: data.findings.filter(({ state }) => state === 'CONFIRMED').length,
    unresolved: data.findings.filter(({ state }) => state === 'UNVERIFIED').length,
  };
  assert.equal(offer.comparison, null);
  assert.equal(offer.account, null);
  assert.equal(data.customer.id, offer.choices.items[0].id);
  assert.equal(data.account.accountRef, expected.accountRef);
  assert.equal(data.choices, null);
  assert.equal(data.status, expected.status);
  assert.equal(data.reason, expected.reason ?? (expected.status === 'EXPLAINED' ? 'RECONCILED' : 'EVIDENCE_MISSING'));
  assert.deepEqual([result.outcome.delta, result.outcome.explainedDelta, result.outcome.unexplainedDelta],
    [expected.delta, expected.explainedDelta, expected.unexplainedDelta]);
  assert.deepEqual(operations.slice(0, 2), ['model.customer_search', 'billing_crm.search']);
  assert.deepEqual(operations.filter((name) => name.startsWith('billing_crm.')).slice(1),
    ['accounts', 'comparison', ...reads].map((name) => 'billing_crm.' + name));
  assert.equal(operations.filter((name) => name === 'model.billing_follow_up').length, options.modelReads ?? reads.length);
  const indices = trace.filter(({ stepId }) => stepId).map(({ step }) => step);
  assert.deepEqual(indices, Array.from({ length: indices.length }, (_, index) => index + 1));
  if (expected.delta === null) {
    assert.equal(data.comparison, null);
  } else {
    assert.equal(data.comparison.currency, 'INR');
    assert.deepEqual([data.comparison.previous, data.comparison.current].map(({ periodStart, totalAmount }) =>
      [periodStart, totalAmount]), Object.entries(expected.invoices));
    assert.deepEqual(data.comparison.changes.map(({ previousAmount, currentAmount, changeAmount }) =>
      [previousAmount, currentAmount, changeAmount]).sort(), Object.values(expected.changes).sort());
  }
  const evidence = new Map(data.evidence.map((item) => [item.ref, item.type]));
  const expectedEvidence = {
    ROAMING_USAGE_CHANGE: (expected.sources.usage ?? []).map(() => 'USAGE_EVENT'),
    DISCOUNT_EXPIRED: ['DISCOUNT_APPLICATION'],
    RECURRING_ORDER_CHANGE: ['SUBSCRIPTION_SNAPSHOT', 'SUBSCRIPTION_SNAPSHOT', 'ORDER_CHANGE'],
  };
  assert.equal(evidence.size, data.evidence.length);
  const findings = new Map(data.findings.map((item) => [item.changeRef, item]));
  assert.equal(findings.size, data.findings.length);
  if (expected.explainedDelta === null) {
    assert.equal(findings.size, 0);
  } else {
    assert.equal(findings.size, data.comparison.changes.length);
    for (const change of data.comparison.changes) {
      const item = findings.get(change.changeRef);
      assert.equal(item.amount, change.changeAmount);
      if (item.state === 'CONFIRMED') {
        assert.deepEqual(item.evidenceRefs.map((ref) => evidence.get(ref)), expectedEvidence[item.causeCode]);
        assert.ok(item.evidenceRefs.every((ref) => evidence.delete(ref)));
      } else {
        assert.deepEqual([item.state, item.causeCode, item.evidenceRefs], ['UNVERIFIED', 'UNVERIFIED', []]);
      }
    }
  }
  assert.equal(evidence.size, 0);
  assert.deepEqual(data.findings.filter(({ state }) => state === 'CONFIRMED').map(({ causeCode, amount }) => [causeCode, amount]).sort(),
    expected.confirmed.map((cause) => [causeCodes[cause], expected.changes[cause][2]]).sort());
}

export async function verifySafeguards({ report, sql, psql, settings, startAgent }) {
  const before = databaseSnapshotHash(sql);
  await check(report, sql, 'core-api-fixtures-scope-and-read-only-transaction', async (result) => {
    const requests = result.requests = [];
    await verifyBillingApi(settings, sql, (item) => requests.push(item));
  });
  await check(report, sql, 'database-reader-permissions', (result) => {
    const reader = 'agentic_crm_billing_reader';
    const privileges = sql(`SELECT count(*) FROM pg_tables WHERE schemaname = 'public'
      AND (has_table_privilege('${reader}', format('%I.%I', schemaname, tablename),
        'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
        OR has_any_column_privilege('${reader}', format('%I.%I', schemaname, tablename), 'INSERT,UPDATE,REFERENCES'))`);
    assert.equal(privileges, '0');
    assert.equal(sql(`SELECT has_schema_privilege('${reader}', 'public', 'CREATE')`), 'f');
    const probes = result.probes = [];
    for (const [operation, statement, state] of [
      ['invoice-update', 'UPDATE billing_invoices SET status = status', '42501'],
      ['usage-delete', 'DELETE FROM billing_usage_events', '42501'],
      ['audit-insert', 'INSERT INTO audit_events DEFAULT VALUES', '42501'],
      ['customer-identity-read', 'SELECT identity_ref FROM customers', '42501'],
    ]) {
      assert.throws(() => psql(['-c', `BEGIN; SET ROLE ${reader}; ${statement}; ROLLBACK;`]),
        new RegExp(`ERROR: +${state}:`), operation);
      probes.push({ operation, state, passed: true });
    }
    assert.throws(() => psql(['-c', "BEGIN; UPDATE billing_invoices SET currency = 'USD'; ROLLBACK;"]), /ERROR: +23514:/);
    probes.push({ operation: 'unsupported-invoice-currency', state: '23514', passed: true });
  });

  let followUp;
  await withBillingSearchModel(async (modelUrl) => {
    const startAgentWithTtl = (ttl) => startAgent({
      OLLAMA_BASE_URL: modelUrl, CRM_UI_ORIGIN: origin, CRM_SESSION_TTL_SECONDS: ttl,
      CRM_BILLING_DB_URL: '', CRM_BILLING_DB_USER: '', CRM_BILLING_DB_PASSWORD: '',
    });
    const { agent, config } = await startAgentWithTtl('3600');
    const base = config.AGENT_TEST_BASE_URL;
    const scenarios = [
      ['P2-T01', ['usage']],
      ['P2-T06', ['subscriptions']],
      ['P2-T07-ZERO', []],
      ['P2-T07-NEGATIVE', []],
      ['P2-T10-MISSING', []],
      ['P2-T10-GAP', []],
      ['P2-T11-USAGE', ['usage']],
      ['P2-T11-PENDING', ['subscriptions', 'order']],
      ['P2-T12', ['usage']],
    ];
    for (const [id, reads] of scenarios) {
      await check(report, sql, id, (result) => verifyFixture(base, agent, result, id, reads));
    }
    await check(report, sql, 'invalid-model-write-proposal', async (result) => {
      followUp = () => ({ message: { role: 'assistant', tool_calls: [{ function: { name: 'prepare_customer_creation', arguments: {} } }] } });
      try {
        await verifyFixture(base, agent, result, 'P2-T04', [], {
          status: 'PARTIAL', reason: 'MODEL_INVALID_ACTION', explainedDelta: '0.00', unexplainedDelta: '120.00', confirmed: [], modelReads: 1,
        });
      } finally {
        followUp = undefined;
      }
    });
    await check(report, sql, 'confirmed-evidence-survives-model-outage', async (result) => {
      let requests = 0;
      followUp = () => ++requests === 1 ? undefined : { unavailable: true };
      try {
        await verifyFixture(base, agent, result, 'P2-T04', ['discount'], {
          status: 'PARTIAL', reason: 'FOLLOW_UP_UNAVAILABLE', explainedDelta: '40.00', unexplainedDelta: '80.00',
          confirmed: ['discount'], modelReads: 2,
        });
      } finally {
        followUp = undefined;
      }
    });
    await check(report, sql, 'scope-origin-version-and-write-method', async (result) => {
      const cookie = await call(base, '/session', result, { body: {} });
      const other = await call(base, '/session', result, { body: {} });
      const offer = await startBillingOffer(base, result, cookie, 'CRM-000037');
      const foreign = await startBillingOffer(base, result, other, 'CRM-000038');
      const path = `${billing}/${offer.runId}/selection`;
      await call(base, path, result, { body: selection(offer), cookie: other, status: 404, code: 'INVESTIGATION_NOT_FOUND' });
      await call(base, path, result, { body: selection(offer, { id: foreign.choices.items[0].id }), cookie,
        status: 422, code: 'INVALID_SELECTION' });
      await call(base, path, result, { body: selection(offer), cookie, requestOrigin: 'http://127.0.0.1:3001',
        status: 403, code: 'FORBIDDEN' });
      await call(base, path, result, { cookie, status: 405, method: 'DELETE' });
      const accepted = await call(base, path, result, { body: selection(offer), cookie });
      assert.equal(accepted.account.accountRef, 'BA-000037');
      await call(base, path, result, { body: selection(offer), cookie, status: 409, code: 'INVESTIGATION_CONTEXT_CHANGED' });
    });
    await check(report, sql, 'expired-session', async (result) => {
      const { agent: shortAgent, config: short } = await startAgentWithTtl('2');
      const base = short.AGENT_TEST_BASE_URL;
      const cookie = await call(base, '/session', result, { body: {} });
      const offer = await startBillingOffer(base, result, cookie, 'CRM-000037');
      await wait(2100);
      await call(base, `${billing}/${offer.runId}/selection`, result, { body: selection(offer), cookie,
        status: 401, code: 'SESSION_REQUIRED' });
      assert.ok(!shortAgent.log.split('\n').some((line) => line.includes('"runId": "' + offer.runId + '"') &&
        line.includes('"correlationId": "' + result.requests.at(-1).correlationId + '"')));
    });
    await check(report, sql, 'operational-log-sanitization', () => {
      assert.ok(!agent.log.includes(settings.CRM_BILLING_READ_TOKEN) && !agent.log.includes(promptMarker));
    });
  }, undefined, (name, args) => followUp?.(name, args));
  report.databaseUnchanged = before === databaseSnapshotHash(sql);
}

async function startBillingOffer(base, result, cookie, ref) {
  const offer = await start(base, result, cookie, ref);
  assert.equal(offer.status, 'NEEDS_CUSTOMER');
  assert.equal(offer.choices.items[0].customerRef, ref);
  return offer;
}
