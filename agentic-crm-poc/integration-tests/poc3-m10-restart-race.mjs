import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

export async function verifyRestartAndRace({ db, settings, core, children, start, java, sql }) {
  assert.match(db, /^agentic_crm_poc3_m10_restart_race_test_[a-z0-9_]+$/);
  const owner = 'm10-restart-race-owner';
  const customer = 'a0000000-0000-4000-8000-000000000001';
  const account = 'a0000000-0000-4000-8002-000000000001';
  const query = (statement) => sql(db, statement);
  async function call(path, { method = 'GET', body } = {}) {
    const response = await fetch(settings.CRM_API_URL + path, { method, headers: {
      Authorization: 'Bearer ' + (method === 'GET' ? settings.CRM_TOOL_TOKEN : settings.CRM_TRUSTED_ACTION_TOKEN),
      'X-CSR-Session': owner, ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(path === '/api/product-orders/confirm' ? { 'Idempotency-Key': randomUUID() } : {}),
    }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    const result = await response.json();
    assert.ok(response.ok, path + ': ' + JSON.stringify(result));
    return result;
  }
  const parent = (await call('/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL')).items[0];
  const base = (await call('/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL')).items[0];
  async function order() {
    const quote = await call('/api/quotes', { method: 'POST', body: {
      customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1',
      configuration: { lines: [{ lineKey: 'L1', parentOfferingId: parent.id,
        baseOfferingId: base.id, addons: [] }], familyGroupRef: null,
      sharedDataAccepted: null, guaranteedLineQuotaRequired: null },
    } });
    return call('/api/product-orders/confirm', { method: 'POST', body: {
      quoteId: quote.id, quoteVersion: quote.version, transactionId: randomUUID(),
    } });
  }
  async function waitFor(statement, expected, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    let actual;
    while (Date.now() < deadline) {
      actual = query(statement);
      if (actual === expected) return;
      await wait(100);
    }
    assert.equal(actual, expected, statement);
  }
  function expireClaim(id) {
    query('ALTER TABLE fulfillment_tasks DISABLE TRIGGER fulfillment_tasks_transition_guard');
    try {
      query(`UPDATE fulfillment_tasks SET lease_until=CURRENT_TIMESTAMP - interval '1 second'
        WHERE order_id='${id}' AND task_type='ACTIVATE' AND state='RUNNING'`);
    } finally {
      query('ALTER TABLE fulfillment_tasks ENABLE TRIGGER fulfillment_tasks_transition_guard');
    }
  }
  function counts(id) {
    return query(`SELECT (SELECT count(*) FROM product_inventory WHERE originating_order_item_id IN
        (SELECT id FROM product_order_items WHERE order_id='${id}')) || '|' ||
      (SELECT count(*) FROM resource_assignments a JOIN resource_reservations r ON r.id=a.reservation_id
        WHERE r.order_id='${id}') || '|' ||
      (SELECT count(*) FROM resource_reservations WHERE order_id='${id}' AND state='HELD')`);
  }

  // Leave the activation claim durable after an injected transaction failure, then kill the JVM.
  query(`CREATE FUNCTION test_restart_assignment_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'injected activation rollback'; END; $$;
    CREATE TRIGGER test_restart_assignment_fault BEFORE INSERT ON resource_assignments
    FOR EACH ROW EXECUTE FUNCTION test_restart_assignment_fault();`);
  const interrupted = await order();
  await waitFor(`SELECT state || '|' || attempt_count FROM fulfillment_tasks
    WHERE order_id='${interrupted.orderId}' AND task_type='ACTIVATE'`, 'RUNNING|1');
  assert.equal(counts(interrupted.orderId), '0|0|2');
  const exited = once(core.child, 'exit');
  core.child.kill('SIGKILL');
  await exited;
  query('DROP TRIGGER test_restart_assignment_fault ON resource_assignments; DROP FUNCTION test_restart_assignment_fault();');
  expireClaim(interrupted.orderId);
  const restarted = await start(children, java,
    ['-jar', 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar', '--server.port=' + new URL(settings.CRM_API_URL).port],
    settings, '.', 'Started CoreCrmApplication');
  await waitFor(`SELECT status FROM product_orders WHERE id='${interrupted.orderId}'`, 'COMPLETED');
  assert.equal(counts(interrupted.orderId), '2|2|0');
  assert.equal(query(`SELECT count(*) FROM fulfillment_attempts WHERE order_id='${interrupted.orderId}'
    AND outcome='ABANDONED'`), '1');
  assert.equal(query(`SELECT count(*) FROM fulfillment_tasks WHERE order_id='${interrupted.orderId}'
    AND state='SUCCEEDED'`), '6');
  console.log('P3-M10 real JVM SIGKILL/restart and lease recovery passed.');

  // Expire holds while activation has the order lock. The expiry request must serialize
  // with activation and leave either a complete assignment or a clean held order.
  query(`CREATE FUNCTION test_slow_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(2); RETURN NEW; END; $$;
    CREATE TRIGGER test_slow_assignment BEFORE INSERT ON resource_assignments
    FOR EACH ROW EXECUTE FUNCTION test_slow_assignment();`);
  const racing = await order();
  await waitFor(`SELECT state FROM fulfillment_tasks WHERE order_id='${racing.orderId}'
    AND task_type='SERVICE_SETUP'`, 'SUCCEEDED');
  query(`UPDATE resource_reservations SET expires_at=CURRENT_TIMESTAMP + interval '1 second',
    version=version+1 WHERE order_id='${racing.orderId}' AND state='HELD'`);
  await waitFor(`SELECT state FROM fulfillment_tasks WHERE order_id='${racing.orderId}'
    AND task_type='ACTIVATE'`, 'RUNNING');
  const started = performance.now();
  const expired = await call(`/api/internal/orders/${racing.orderId}/expire-resources`, { method: 'POST' });
  const elapsed = Math.round(performance.now() - started);
  let status;
  const deadline = Date.now() + 55000;
  while (Date.now() < deadline) {
    status = query(`SELECT status FROM product_orders WHERE id='${racing.orderId}'`);
    if (status === 'COMPLETED' || status === 'HELD') break;
    await wait(250);
  }
  assert.ok(['COMPLETED', 'HELD'].includes(status), 'Race did not settle: ' + status + ' | ' +
    query(`SELECT task_type || ':' || state FROM fulfillment_tasks WHERE order_id='${racing.orderId}' ORDER BY task_key`));
  if (status === 'COMPLETED') {
    assert.equal(counts(racing.orderId), '2|2|0');
    assert.equal(query(`SELECT count(*) FROM resource_reservations WHERE order_id='${racing.orderId}'
      AND state='ASSIGNED'`), '2');
  } else {
    assert.equal(counts(racing.orderId), '0|0|0');
    assert.equal(query(`SELECT count(*) FROM resource_reservations WHERE order_id='${racing.orderId}'
      AND state IN ('EXPIRED','RELEASED')`), '2');
  }
  assert.ok(['EXPIRED_0', 'EXPIRED_2'].includes(expired.state));
  assert.ok(elapsed >= 500, 'Expiry did not overlap the delayed activation: ' + elapsed + ' ms');
  query('DROP TRIGGER test_slow_assignment ON resource_assignments; DROP FUNCTION test_slow_assignment();');
  console.log('P3-M10 timed expiry/activation serialization passed (' + elapsed + ' ms; ' +
    expired.state + '; ' + status + ').');
  assert.ok(restarted.child.exitCode === null);
}
