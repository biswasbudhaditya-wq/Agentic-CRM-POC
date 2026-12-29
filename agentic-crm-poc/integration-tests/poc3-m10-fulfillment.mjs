import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m10_(?:flow|flow_upgrade|flow_family|flow_partial|flow_fault|flow_latefault|flow_limit|flow_expiry)_test_[a-z0-9_]+$/);
const core = process.env.CRM_API_URL;
const customer = 'a0000000-0000-4000-8000-000000000001';
const account = 'a0000000-0000-4000-8002-000000000001';
const owner = 'm10-flow-owner';
function sql(statement) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
    { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function call(path, { method = 'GET', body } = {}) {
  const response = await fetch(core + path, { method, headers: {
    Authorization: 'Bearer ' + (path.startsWith('/api/catalog/') || path.startsWith('/api/product-orders/') && method === 'GET'
      ? process.env.CRM_TOOL_TOKEN : process.env.CRM_TRUSTED_ACTION_TOKEN),
    'X-CSR-Session': owner,
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(path === '/api/product-orders/confirm' ? { 'Idempotency-Key': randomUUID() } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const payload = await response.json();
  assert.ok(response.ok, path + ': ' + JSON.stringify(payload));
  return payload;
}
const parent = (await call('/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL')).items[0];
const base = (await call('/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL')).items[0];
async function order(configuration) {
  const quote = await call('/api/quotes', { method: 'POST', body: {
    customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1',
    configuration: configuration ?? { lines: [{ lineKey: 'L1', parentOfferingId: parent.id,
      baseOfferingId: base.id, addons: [] }], familyGroupRef: null,
      sharedDataAccepted: null, guaranteedLineQuotaRequired: null },
  } });
  return call('/api/product-orders/confirm', { method: 'POST', body: {
    quoteId: quote.id, quoteVersion: quote.version, transactionId: randomUUID(),
  } });
}
async function finalStatus(id, timeoutMs = 18000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const detail = await call('/api/product-orders/' + id);
    if (['COMPLETED', 'HELD', 'FAILED'].includes(detail.status)) return detail;
    await wait(250);
  }
  throw new Error('Order did not reach a terminal or held status: ' + id + ' | ' +
    sql(`SELECT status || ':' || version FROM product_orders WHERE id='${id}'`) + ' | ' +
    sql(`SELECT task_type || ':' || state FROM fulfillment_tasks WHERE order_id='${id}' ORDER BY task_key`));
}
if (process.env.CRM_M10_SCENARIO === 'family') {
  const primary = (await call('/api/catalog/offerings?offeringRef=F899-P&lifecycle=ALL')).items[0];
  const member = (await call('/api/catalog/offerings?offeringRef=F899-M&lifecycle=ALL')).items[0];
  const family = await order({ lines: ['L1', 'L2', 'L3'].map((lineKey, index) => ({
    lineKey, parentOfferingId: parent.id,
    baseOfferingId: index === 0 ? primary.id : member.id, addons: [],
  })), familyGroupRef: 'FAMILY-899', sharedDataAccepted: true,
    guaranteedLineQuotaRequired: false });
  const detail = await finalStatus(family.orderId, 21000);
  assert.equal(detail.status, 'COMPLETED');
  assert.equal(detail.tasks.filter((task) => task.state === 'SUCCEEDED').length, 14);
  assert.equal(sql(`SELECT count(*) FROM product_inventory WHERE originating_order_item_id IN
    (SELECT id FROM product_order_items WHERE order_id='${family.orderId}')`), '6');
  assert.equal(sql(`SELECT count(*) FROM resource_assignments a JOIN resource_reservations r
    ON r.id=a.reservation_id WHERE r.order_id='${family.orderId}'`), '6');
  assert.equal(sql(`SELECT count(*) FROM subscription_groups WHERE source_quote_id IN
    (SELECT quote_id FROM product_orders WHERE id='${family.orderId}') AND status='ACTIVE'`), '1');
  assert.equal(sql(`SELECT count(*) FROM subscription_group_members m JOIN subscription_groups g
    ON g.id=m.group_id WHERE g.source_quote_id IN
    (SELECT quote_id FROM product_orders WHERE id='${family.orderId}')`), '3');
  assert.equal(sql(`SELECT count(DISTINCT active_from) FROM product_inventory WHERE
    originating_order_item_id IN (SELECT id FROM product_order_items WHERE order_id='${family.orderId}')`), '1');
  console.log('P3-M10 atomic three-line family activation passed.');
  process.exit(0);
}
if (process.env.CRM_M10_SCENARIO === 'partial') {
  // Disposable fixture fault: leave numbers available but remove SIM candidates.
  sql("DELETE FROM resource_inventory WHERE resource_type='SIM'");
  const item = await order();
  const detail = await finalStatus(item.orderId, 12000);
  assert.equal(detail.status, 'HELD');
  assert.equal(detail.fallout[0].reasonCode, 'SIM_UNAVAILABLE');
  assert.equal(sql(`SELECT state FROM resource_reservations WHERE order_id='${item.orderId}'
    AND resource_type='MSISDN'`), 'RELEASED');
  assert.equal(sql(`SELECT count(*) FROM resource_inventory WHERE resource_type='MSISDN'
    AND status='AVAILABLE'`), '8');
  assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');
  const retry = await fetch(core + `/api/internal/orders/${item.orderId}/lines/L1/reserve-resources`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + process.env.CRM_TRUSTED_ACTION_TOKEN,
      'X-CSR-Session': owner }, signal: AbortSignal.timeout(5000),
  });
  assert.equal(retry.status, 409);
  console.log('P3-M10 partial hold cleanup after SIM shortage passed.');
  process.exit(0);
}
function expireClaim(id) {
  sql('ALTER TABLE fulfillment_tasks DISABLE TRIGGER fulfillment_tasks_transition_guard');
  try {
    sql(`UPDATE fulfillment_tasks SET lease_until=CURRENT_TIMESTAMP - interval '1 second'
      WHERE order_id='${id}' AND task_type='ACTIVATE' AND state='RUNNING'`);
  } finally {
    sql('ALTER TABLE fulfillment_tasks ENABLE TRIGGER fulfillment_tasks_transition_guard');
  }
}
if (['fault', 'latefault', 'limit', 'expiry'].includes(process.env.CRM_M10_SCENARIO)) {
  const lateFault = process.env.CRM_M10_SCENARIO === 'latefault';
  const faultTable = lateFault ? 'product_orders' : 'resource_assignments';
  // Disposable-only failure: either first assignment or final order completion after all domain effects.
  sql(`CREATE FUNCTION test_assignment_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected activation rollback'; END; $$;
    CREATE TRIGGER test_assignment_fault BEFORE ${lateFault ? 'UPDATE' : 'INSERT'} ON ${faultTable}
    FOR EACH ROW ${lateFault ? "WHEN (NEW.status='COMPLETED')" : ''} EXECUTE FUNCTION test_assignment_fault();`);
  const item = await order();
  async function awaitActivation(number) {
    const until = Date.now() + 14000;
    let state;
    while (Date.now() < until) {
      state = sql(`SELECT state || '|' || attempt_count FROM fulfillment_tasks
        WHERE order_id='${item.orderId}' AND task_type='ACTIVATE'`);
      if (state === `RUNNING|${number}`) return;
      await wait(200);
    }
    assert.equal(state, `RUNNING|${number}`);
  }
  await awaitActivation(1);
  await wait(500);
  assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');
  assert.equal(sql('SELECT count(*) FROM resource_assignments'), '0');
  assert.equal(sql(`SELECT count(*) FROM resource_reservations WHERE order_id='${item.orderId}'
    AND state='HELD'`), '2');
  if (lateFault) {
    assert.equal(sql(`SELECT status FROM product_orders WHERE id='${item.orderId}'`), 'IN_PROGRESS');
    assert.equal(sql("SELECT count(*) FROM resource_inventory WHERE status='ASSIGNED'"), '0');
    assert.equal(sql("SELECT count(*) FROM synthetic_billing_profiles WHERE status='ACTIVE'"), '0');
    assert.equal(sql("SELECT count(*) FROM service_inventory WHERE state='ACTIVE'"), '0');
    assert.equal(sql("SELECT count(*) FROM synthetic_billing_profiles WHERE status='STAGED'"), '1');
    assert.equal(sql("SELECT count(*) FROM service_inventory WHERE state='STAGED'"), '1');
    assert.equal(sql(`SELECT count(*) FROM fulfillment_tasks WHERE order_id='${item.orderId}' AND task_type='ACTIVATE' AND state='SUCCEEDED'`), '0');
  }
  if (process.env.CRM_M10_SCENARIO === 'limit') {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (attempt > 1) { await awaitActivation(attempt); await wait(500); }
      expireClaim(item.orderId);
    }
    const detail = await finalStatus(item.orderId, 10000);
    assert.equal(detail.status, 'FAILED');
    assert.equal(detail.attempts.filter((attempt) => attempt.outcome === 'ABANDONED').length, 3);
    assert.equal(sql(`SELECT state || '|' || result_code FROM fulfillment_tasks
      WHERE order_id='${item.orderId}' AND task_type='ACTIVATE'`),
    'FAILED|TECHNICAL_RETRY_EXHAUSTED');
    assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');
    assert.equal(sql(`SELECT count(*) FROM resource_reservations WHERE order_id='${item.orderId}'
      AND state='HELD'`), '0');
    console.log('P3-M10 three-attempt technical limit and cleanup passed.');
    process.exit(0);
  }
  sql(`DROP TRIGGER test_assignment_fault ON ${faultTable}; DROP FUNCTION test_assignment_fault();`);
  if (process.env.CRM_M10_SCENARIO === 'expiry') {
    sql(`UPDATE resource_reservations SET expires_at=created_at + interval '1 second',
      version=version+1 WHERE order_id='${item.orderId}' AND state='HELD'`);
    expireClaim(item.orderId);
    const detail = await finalStatus(item.orderId, 12000);
    assert.equal(detail.status, 'HELD');
    assert.equal(detail.fallout[0].reasonCode, 'RESERVATION_EXPIRED');
    assert.equal(sql(`SELECT count(*) FROM resource_reservations WHERE order_id='${item.orderId}'
      AND state='EXPIRED'`), '2');
    assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');
    console.log('P3-M10 expired holds block activation and release resources.');
    process.exit(0);
  }
  expireClaim(item.orderId);
  const detail = await finalStatus(item.orderId, 12000);
  assert.equal(detail.status, 'COMPLETED');
  assert.equal(detail.attempts.filter((attempt) => attempt.outcome === 'ABANDONED').length, 1);
  assert.equal(detail.attempts.filter((attempt) => attempt.outcome === 'SUCCEEDED').length, 6);
  assert.equal(sql('SELECT count(*) FROM product_inventory'), '2');
  assert.equal(sql('SELECT count(*) FROM resource_assignments'), '2');
  console.log('P3-M10 activation rollback and bounded expired-lease recovery passed.');
  process.exit(0);
}
const first = await order();
const completed = await finalStatus(first.orderId, 16000);
assert.equal(completed.status, 'COMPLETED');
assert.equal(completed.tasks.filter((task) => task.state === 'SUCCEEDED').length, 6);
assert.equal(completed.attempts.length, 6);
assert.equal(completed.fallout.length, 0);
assert.deepEqual(completed.history.map((event) => event.newStatus),
  ['ACKNOWLEDGED', 'IN_PROGRESS', 'COMPLETED']);
assert.equal(sql(`SELECT count(*) FROM product_inventory WHERE originating_order_item_id IN
  (SELECT id FROM product_order_items WHERE order_id='${first.orderId}')`), '2');
assert.equal(sql(`SELECT count(*) FROM resource_assignments a JOIN resource_reservations r
  ON r.id=a.reservation_id WHERE r.order_id='${first.orderId}'`), '2');
assert.equal(sql(`SELECT count(*) FROM synthetic_billing_profiles WHERE order_id='${first.orderId}'
  AND status='ACTIVE' AND subscription_id IS NOT NULL`), '1');
assert.equal(sql(`SELECT count(*) FROM service_inventory WHERE order_id='${first.orderId}'
  AND state='ACTIVE' AND subscription_id IS NOT NULL`), '1');

// Eight more orders compete for the seven remaining number/SIM pairs.
const remaining = await Promise.all(Array.from({ length: 8 }, () => order()));
const results = await Promise.all(remaining.map((item) => finalStatus(item.orderId, 45000)));
assert.equal(results.filter((item) => item.status === 'COMPLETED').length, 7);
const blocked = results.find((item) => item.status === 'HELD');
assert.ok(blocked);
assert.equal(blocked.fallout.length, 1);
assert.match(blocked.fallout[0].reasonCode, /^(MSISDN|SIM)_UNAVAILABLE$/);
assert.equal(sql(`SELECT count(*) FROM product_inventory WHERE originating_order_item_id IN
  (SELECT id FROM product_order_items WHERE order_id='${blocked.id}')`), '0');
assert.equal(sql(`SELECT count(*) FROM resource_reservations WHERE order_id='${blocked.id}'
  AND state='HELD'`), '0');
assert.equal(sql(`SELECT count(*) FROM resource_assignments`), '16');
assert.equal(sql(`SELECT count(*) FROM product_inventory WHERE status='ACTIVE'`), '16');
assert.equal(sql(`SELECT count(*) FROM fulfillment_attempts WHERE outcome='RUNNING'`), '0');
console.log('P3-M10 deterministic success, eight-way pool competition, fallout and activation passed.');
