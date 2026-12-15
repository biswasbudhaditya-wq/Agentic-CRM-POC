import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m10_(?:claim|upgrade)_test_[a-z0-9_]+$/);
const core = process.env.CRM_API_URL;
const owner = 'm10-claim-owner';
const customer = 'a0000000-0000-4000-8000-000000000001';
const account = 'a0000000-0000-4000-8002-000000000001';

function sql(statement, success = true) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
    { encoding: 'utf8' });
  assert.equal(result.status === 0, success, result.stderr);
  return result.stdout.trim();
}
async function call(path, { method = 'GET', body, token = process.env.CRM_TOOL_TOKEN,
  session = owner, expected = 200 } = {}) {
  const response = await fetch(core + path, { method, headers: {
    Authorization: 'Bearer ' + token, 'X-CSR-Session': session,
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(path === '/api/product-orders/confirm' ? { 'Idempotency-Key': randomUUID() } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const payload = await response.json();
  assert.equal(response.status, expected, path + ': ' + JSON.stringify(payload));
  return payload;
}
assert.equal(sql(`SELECT has_table_privilege('agentic_crm_app','fulfillment_attempts','INSERT'),
  has_table_privilege('agentic_crm_app','service_inventory','INSERT'),
  has_table_privilege('agentic_crm_app','product_inventory','INSERT')`), 't|f|f');
const parent = (await call('/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL')).items[0];
const base = (await call('/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL')).items[0];
const quote = await call('/api/quotes', { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN,
  body: { customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1',
    configuration: { lines: [{ lineKey: 'L1', parentOfferingId: parent.id, baseOfferingId: base.id, addons: [] }],
      familyGroupRef: null, sharedDataAccepted: null, guaranteedLineQuotaRequired: null } }, expected: 201 });
const order = await call('/api/product-orders/confirm', { method: 'POST',
  token: process.env.CRM_TRUSTED_ACTION_TOKEN,
  body: { quoteId: quote.id, quoteVersion: quote.version, transactionId: randomUUID() }, expected: 201 });
const claimPath = `/api/internal/orders/${order.orderId}/claim-task`;
assert.equal((await call(claimPath, { method: 'POST', expected: 403 })).code, 'FORBIDDEN');
assert.equal((await call(claimPath, { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN,
  session: 'another-owner', expected: 404 })).code, 'ORDER_NOT_FOUND');
const parallel = await Promise.all([0,1].map(() => call(claimPath,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN })));
const first = parallel.find((item) => item.state === 'CLAIMED');
assert.ok(first);
assert.equal(first.taskType, 'VALIDATE');
assert.equal(first.attemptNo, 1);
assert.ok(new Date(first.leaseUntil).getTime() > Date.now());
assert.equal(parallel.filter((item) => item.state === 'CLAIMED').length, 1);
assert.equal(parallel.filter((item) => item.state === 'NO_ELIGIBLE_TASK').length, 1);
assert.equal(sql(`SELECT status || '|' || version FROM product_orders WHERE id='${order.orderId}'`),
  'IN_PROGRESS|2');
assert.equal(sql(`SELECT count(*) FROM fulfillment_attempts WHERE order_id='${order.orderId}'`), '1');
assert.equal(sql(`SELECT count(*) FROM order_status_history WHERE order_id='${order.orderId}'`), '2');
assert.equal(sql(`UPDATE fulfillment_tasks SET state='SUCCEEDED',version=version+1,
  claim_token=NULL,lease_until=NULL,result_code='OK'
  WHERE id='${first.taskId}' AND claim_token='${randomUUID()}' RETURNING id`), '');
assert.equal(sql(`SELECT state FROM fulfillment_tasks WHERE id='${first.taskId}'`), 'RUNNING');
sql(`UPDATE fulfillment_tasks SET state='SUCCEEDED',version=version+1,
  claim_token=NULL,lease_until=NULL,result_code='OK'
  WHERE id='${first.taskId}' AND claim_token='${first.claimToken}'`, false);
sql(`UPDATE fulfillment_attempts SET outcome='SUCCEEDED',ended_at=CURRENT_TIMESTAMP
  WHERE id='${first.attemptId}' AND claim_token='${first.claimToken}'`, false);
sql(`INSERT INTO order_fallout_events(id,order_id,task_id,attempt_id,reason_code,evidence_ref)
  VALUES ('${randomUUID()}','${order.orderId}','${first.taskId}','${first.attemptId}',
    'TEST_FAILURE','EVD-${randomUUID()}')`, false);
assert.equal(sql(`SELECT state FROM fulfillment_tasks WHERE id='${first.taskId}'`), 'RUNNING');

// Simulate the future validated local effect boundary in this disposable test only.
sql(`BEGIN;
  UPDATE fulfillment_attempts SET outcome='SUCCEEDED',ended_at=CURRENT_TIMESTAMP
    WHERE id='${first.attemptId}' AND claim_token='${first.claimToken}' AND outcome='RUNNING';
  UPDATE fulfillment_tasks SET state='SUCCEEDED',version=version+1,
    claim_token=NULL,lease_until=NULL,result_code='OK'
    WHERE id='${first.taskId}' AND claim_token='${first.claimToken}'
      AND version=${first.taskVersion} AND state='RUNNING';
  UPDATE product_orders SET version=version+1 WHERE id='${order.orderId}';
  COMMIT;`);
assert.equal(sql(`UPDATE fulfillment_tasks SET state='SUCCEEDED',version=version+1,
  claim_token=NULL,lease_until=NULL,result_code='OK'
  WHERE id='${first.taskId}' AND claim_token='${first.claimToken}'
    AND version=${first.taskVersion} RETURNING id`), '');
assert.equal(sql(`SELECT count(*) FROM fulfillment_attempts
  WHERE task_id='${first.taskId}' AND outcome='SUCCEEDED'`), '1');
const secondWave = await Promise.all([0,1].map(() => call(claimPath,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN })));
assert.equal(secondWave.filter((item) => item.state === 'CLAIMED').length, 2);
assert.deepEqual(secondWave.map((item) => item.taskType).sort(), ['RESERVE_MSISDN','RESERVE_SIM']);
assert.equal(new Set(secondWave.map((item) => item.taskId)).size, 2);
assert.equal((await call(claimPath, { method: 'POST',
  token: process.env.CRM_TRUSTED_ACTION_TOKEN })).state, 'NO_ELIGIBLE_TASK');
assert.equal(sql(`SELECT count(*) FROM fulfillment_attempts WHERE order_id='${order.orderId}'`), '3');
assert.equal(sql(`SELECT count(*) FROM fulfillment_tasks WHERE order_id='${order.orderId}' AND state='RUNNING'`), '2');
assert.equal(sql(`SELECT count(*) FROM fulfillment_tasks WHERE order_id='${order.orderId}' AND state='PENDING'`), '3');
assert.equal(sql(`SELECT status || '|' || version FROM product_orders WHERE id='${order.orderId}'`),
  'IN_PROGRESS|5');
assert.equal(sql(`SELECT count(*) FROM resource_reservations`), '0');
assert.equal(sql(`SELECT count(*) FROM order_fallout_events`), '0');
console.log('P3-M10 claim/attempt ownership, dependency, concurrency and stale token checks passed.');
