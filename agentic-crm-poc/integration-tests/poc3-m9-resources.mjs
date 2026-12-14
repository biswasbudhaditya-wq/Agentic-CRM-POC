import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m9_resources_test_[a-z0-9_]+$/);
const core = process.env.CRM_API_URL;
const agent = process.env.AGENT_TEST_BASE_URL;
const owner = 'm9-resource-owner';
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
    ...(method === 'POST' && path === '/api/product-orders/confirm' ? { 'Idempotency-Key': randomUUID() } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const payload = await response.json();
  assert.equal(response.status, expected, path + ': ' + JSON.stringify(payload));
  return payload;
}
const offerings = (await call('/api/catalog/offerings?lifecycle=ALL')).items;
const parent = offerings.find((item) => item.offeringRef === 'MOB-POST') ??
  (await call('/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL')).items[0];
const base = offerings.find((item) => item.offeringRef === 'POST-499') ??
  (await call('/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL')).items[0];
async function order(lineKey = 'L1') {
  const quote = await call('/api/quotes', { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN,
    body: { customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1',
      configuration: { lines: [{ lineKey, parentOfferingId: parent.id, baseOfferingId: base.id, addons: [] }],
        familyGroupRef: null, sharedDataAccepted: null, guaranteedLineQuotaRequired: null } }, expected: 201 });
  return call('/api/product-orders/confirm', { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN,
    body: { quoteId: quote.id, quoteVersion: quote.version, transactionId: randomUUID() }, expected: 201 });
}
assert.equal(sql(`SELECT has_table_privilege('agentic_crm_app','resource_assignments','INSERT')`), 'f');
const list = await call('/api/resources?limit=20');
assert.equal(list.items.length, 16);
assert.equal(list.items[0].resourceRef, 'MSISDN-000001');
assert.equal(list.items[0].syntheticIdentifier, '4706267890');
assert.equal(list.items.find((item) => item.resourceRef === 'SIM-000004').syntheticIdentifier, '007143213367840');
assert.ok(list.items.every((item) => new RegExp(item.resourceType === 'SIM' ? '^[0-9]{15}$' : '^[0-9]{10}$')
  .test(item.syntheticIdentifier)));
assert.equal((await call('/api/resources?type=SIM&limit=2')).nextCursor, 'SIM-000002');
await call('/api/resources?type=INVALID', { expected: 400 });
const first = await order();
const reservePath = `/api/internal/orders/${first.orderId}/lines/L1/reserve-resources`;
await call(reservePath, { method: 'POST', expected: 403 });
await call(reservePath, { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN,
  session: 'foreign-owner', expected: 404 });
const held = await call(reservePath, { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
assert.deepEqual(held.holds.map((item) => item.resourceRef), ['MSISDN-000001', 'SIM-000001']);
assert.equal((await call(reservePath, { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN })).holds[0].reservationId,
  held.holds[0].reservationId);
assert.equal(sql("SELECT count(*) FROM resource_reservations WHERE state='HELD'"), '2');
assert.equal(sql("SELECT count(*) FROM resource_inventory WHERE status='RESERVED'"), '2');
const second = await order();
const secondPath = `/api/internal/orders/${second.orderId}/lines/L1/reserve-resources`;
const secondHold = await call(secondPath, { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
assert.deepEqual(secondHold.holds.map((item) => item.resourceRef), ['MSISDN-000002', 'SIM-000002']);
const expiredId = held.holds[0].reservationId;
sql(`UPDATE resource_reservations SET expires_at=created_at + interval '1 millisecond',
  version=version+1 WHERE id='${expiredId}'`);
const expired = await call(`/api/internal/orders/${first.orderId}/expire-resources`,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
assert.equal(expired.state, 'EXPIRED_2');
assert.equal(sql(`SELECT state FROM resource_reservations WHERE id='${expiredId}'`), 'EXPIRED');
assert.equal(sql("SELECT status FROM resource_inventory WHERE resource_ref='MSISDN-000001'"), 'AVAILABLE');
sql(`UPDATE resource_reservations SET state='ASSIGNED',version=version+1 WHERE id='${expiredId}'`, false);
sql(`UPDATE resource_inventory SET status='ASSIGNED',version=version+1
  WHERE resource_ref='MSISDN-000001'`, false);
const released = await call(`/api/internal/orders/${first.orderId}/release-resources`,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
assert.equal(released.state, 'RELEASED_0');
assert.equal(sql("SELECT status FROM resource_inventory WHERE resource_ref='SIM-000001'"), 'AVAILABLE');
assert.equal(sql("SELECT count(*) FROM resource_reservations WHERE state='ASSIGNED'"), '0');
const competing = await Promise.all([order(), order()]);
const competition = await Promise.all(competing.map((item) => call(
  `/api/internal/orders/${item.orderId}/lines/L1/reserve-resources`,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN })));
assert.equal(new Set(competition.flatMap((item) => item.holds.map((hold) => hold.resourceRef))).size, 4);
for (let n = 0; n < 5; n += 1) {
  const next = await order();
  const result = await call(`/api/internal/orders/${next.orderId}/lines/L1/reserve-resources`,
    { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
  assert.equal(result.state, 'HELD');
}
assert.equal(sql("SELECT count(*) FROM resource_inventory WHERE resource_type='SIM' AND status='RESERVED'"), '8');
const msisdn = secondHold.holds.find((item) => item.resourceRef.startsWith('MSISDN-'));
sql(`BEGIN;
  UPDATE resource_reservations SET state='RELEASED',ended_at=CURRENT_TIMESTAMP,version=version+1
    WHERE id='${msisdn.reservationId}';
  UPDATE resource_inventory SET status='AVAILABLE',version=version+1
    WHERE resource_ref='${msisdn.resourceRef}';
  COMMIT;`);
const scarce = await order();
const scarceResult = await call(`/api/internal/orders/${scarce.orderId}/lines/L1/reserve-resources`,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
assert.equal(scarceResult.state, 'EXHAUSTED_SIM');
assert.equal(sql(`SELECT count(*) FROM resource_reservations WHERE order_id='${scarce.orderId}' AND state='HELD'`), '0');
assert.equal(sql(`SELECT status FROM resource_inventory WHERE resource_ref='${msisdn.resourceRef}'`), 'AVAILABLE');
assert.equal(sql("SELECT count(*) FROM resource_reservations WHERE state='HELD' AND resource_type='SIM'"), '8');
await call(`/api/internal/orders/${competing[0].orderId}/release-resources`,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
const expiringOrder = await order();
const expiringPath = `/api/internal/orders/${expiringOrder.orderId}/lines/L1/reserve-resources`;
const expiringHold = await call(expiringPath,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN });
sql(`UPDATE resource_reservations SET expires_at=created_at + interval '1 millisecond',
  version=version+1 WHERE id='${expiringHold.holds[0].reservationId}'`);
assert.equal((await call(expiringPath,
  { method: 'POST', token: process.env.CRM_TRUSTED_ACTION_TOKEN })).state, 'EXPIRED');
assert.equal(sql(`SELECT count(*) FROM resource_reservations
  WHERE order_id='${expiringOrder.orderId}' AND state='HELD'`), '0');
const sessionResponse = await fetch(agent + '/session', { method: 'POST', headers: { Origin: process.env.CRM_UI_ORIGIN } });
assert.equal(sessionResponse.status, 200);
const cookie = sessionResponse.headers.get('set-cookie')?.split(';')[0];
const gateway = await fetch(agent + '/resources?type=MSISDN&limit=2', { headers: { Cookie: cookie,
  Origin: process.env.CRM_UI_ORIGIN } });
const gatewayBody = await gateway.json();
assert.equal(gateway.status, 200, JSON.stringify(gatewayBody));
assert.equal(gatewayBody.items.length, 2);
assert.equal(gatewayBody.items[0].syntheticIdentifier, '4706267890');
console.log('P3-M9 deterministic reservations, scope, expiry, release and gateway enquiry passed.');
