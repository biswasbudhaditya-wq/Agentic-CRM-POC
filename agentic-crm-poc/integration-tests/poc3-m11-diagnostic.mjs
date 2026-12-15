import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m11_diagnostic_test_[a-z0-9_]+$/);
const core = process.env.CRM_API_URL;
const agent = process.env.AGENT_TEST_BASE_URL;
const origin = process.env.CRM_UI_ORIGIN ?? 'http://127.0.0.1:3000';
const customer = 'a0000000-0000-4000-8000-000000000001';
const account = 'a0000000-0000-4000-8002-000000000001';
const owner = 'm11-integration-owner';
function sql(statement) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
    { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function coreCall(path, { method = 'GET', body } = {}) {
  const response = await fetch(core + path, { method, headers: {
    Authorization: 'Bearer ' + (method === 'GET' ? process.env.CRM_TOOL_TOKEN : process.env.CRM_TRUSTED_ACTION_TOKEN),
    'X-CSR-Session': owner, ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(path === '/api/product-orders/confirm' ? { 'Idempotency-Key': randomUUID() } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  return [response.status, await response.json()];
}
async function accepted(path, options) {
  const [status, result] = await coreCall(path, options);
  assert.ok(status >= 200 && status < 300, path + ': ' + JSON.stringify(result));
  return result;
}
const parent = (await accepted('/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL')).items[0];
const base = (await accepted('/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL')).items[0];
async function order() {
  const quote = await accepted('/api/quotes', { method: 'POST', body: {
    customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1',
    configuration: { lines: [{ lineKey: 'L1', parentOfferingId: parent.id,
      baseOfferingId: base.id, addons: [] }], familyGroupRef: null,
    sharedDataAccepted: null, guaranteedLineQuotaRequired: null },
  } });
  return accepted('/api/product-orders/confirm', { method: 'POST', body: {
    quoteId: quote.id, quoteVersion: quote.version, transactionId: randomUUID(),
  } });
}
async function status(orderId, expected) {
  for (let n = 0; n < 110; n++) {
    const result = await accepted('/api/product-orders/' + orderId);
    if (result.status === expected) return result;
    await wait(200);
  }
  throw new Error('Order did not reach ' + expected);
}
const complete = await order();
const completed = await status(complete.orderId, 'COMPLETED');
const snapshotPath = (id, revision, ownerAccount = account) =>
  `/api/customers/${customer}/accounts/${ownerAccount}/orders/${id}/diagnostic-snapshot?revision=${revision}`;
const [successStatus, success] = await coreCall(snapshotPath(complete.orderId, completed.version));
assert.equal(successStatus, 200);
assert.equal(success.tasks.length, 6);
assert.equal(success.attempts.length, 6);
assert.equal(success.reservations.filter((item) => item.state === 'ASSIGNED').length, 2);
assert.equal(success.billingProfiles[0].state, 'ACTIVE');
assert.equal(success.serviceProfiles[0].state, 'ACTIVE');
assert.equal((await coreCall(snapshotPath(complete.orderId, completed.version - 1)))[0], 409);
assert.equal((await coreCall(snapshotPath(complete.orderId, completed.version,
  'a0000000-0000-4000-8002-000000000002')))[0], 404);

// Disposable fixture: remove only unassigned SIM candidates, then preserve the recorded failure.
sql("DELETE FROM resource_inventory WHERE resource_type='SIM' AND status='AVAILABLE'");
const blocked = await order();
const held = await status(blocked.orderId, 'HELD');
const [heldStatus, evidence] = await coreCall(snapshotPath(blocked.orderId, held.version));
assert.equal(heldStatus, 200);
assert.equal(evidence.fallout[0].reasonCode, 'SIM_UNAVAILABLE');
assert.equal(evidence.attempts.some((item) => item.reasonCode === 'SIM_UNAVAILABLE'), true);
assert.equal(evidence.reservations.some((item) => item.state === 'RELEASED'), true);
assert.equal(evidence.billingProfiles.length, 0);
assert.equal(evidence.serviceProfiles.length, 0);

const opened = await fetch(agent + '/session', { method: 'POST', headers: { Origin: origin } });
assert.equal(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
async function gateway(path, { method = 'GET', body } = {}) {
  const response = await fetch(agent + path, { method, headers: {
    Cookie: cookie, Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  return [response.status, await response.json()];
}
const [searchStatus, searched] = await gateway('/manual/customers?customerRef=CRM-000001');
assert.equal(searchStatus, 200);
let [workspaceStatus, workspace] = await gateway('/workspace');
assert.equal(workspaceStatus, 200);
[workspaceStatus, workspace] = await gateway('/workspace/selection', { method: 'POST', body: {
  contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: searched.items[0].id,
} });
assert.equal(workspaceStatus, 200);
const [accountsStatus, accounts] = await gateway('/manual/customers/' + customer + '/accounts');
assert.equal(accountsStatus, 200);
[workspaceStatus, workspace] = await gateway('/workspace/selection', { method: 'POST', body: {
  contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id,
} });
assert.equal(workspaceStatus, 200);
const digestBefore = sql(`SELECT (SELECT count(*) FROM product_orders) || '|' ||
  (SELECT count(*) FROM fulfillment_attempts) || '|' ||
  (SELECT count(*) FROM resource_reservations) || '|' ||
  (SELECT count(*) FROM product_inventory)`);
const request = { contextVersion: workspace.contextVersion, orderId: blocked.orderId, mode: 'DETERMINISTIC' };
const [rulesStatus, rules] = await gateway('/order-investigations', { method: 'POST', body: request });
assert.equal(rulesStatus, 200, JSON.stringify(rules));
assert.equal(rules.status, 'EXPLAINED');
assert.equal(rules.findings[0].reasonCode, 'SIM_UNAVAILABLE');
assert.equal(rules.executionMode, 'DETERMINISTIC');
const [offlineStatus, offline] = await gateway('/order-investigations', { method: 'POST', body: {
  ...request, mode: 'AGENTIC',
} });
assert.equal(offlineStatus, 200, JSON.stringify(offline));
assert.equal(offline.executionMode, 'DETERMINISTIC_FALLBACK');
assert.deepEqual(offline.findings, rules.findings);
assert.equal(sql(`SELECT (SELECT count(*) FROM product_orders) || '|' ||
  (SELECT count(*) FROM fulfillment_attempts) || '|' ||
  (SELECT count(*) FROM resource_reservations) || '|' ||
  (SELECT count(*) FROM product_inventory)`), digestBefore);
assert.equal((await gateway('/order-investigations/' + offline.runId))[0], 200);
// Disposable-only revision fault. The accepted-order seal correctly rejects direct updates.
sql(`BEGIN; ALTER TABLE product_orders DISABLE TRIGGER product_orders_seal_guard;
  UPDATE product_orders SET version=version+1 WHERE id='${blocked.orderId}';
  ALTER TABLE product_orders ENABLE TRIGGER product_orders_seal_guard; COMMIT;`);
const [staleStatus, stale] = await gateway('/order-investigations/' + offline.runId);
assert.equal(staleStatus, 409);
assert.equal(stale.code, 'STALE_ORDER');
const [restartStatus, restarted] = await gateway('/order-investigations/' + offline.runId + '/restart', {
  method: 'POST', body: { version: offline.version, contextVersion: workspace.contextVersion },
});
assert.equal(restartStatus, 200, JSON.stringify(restarted));
assert.equal(restarted.orderRevision, held.version + 1);
assert.equal(restarted.status, 'EXPLAINED');
console.log('P3-M11 Core snapshot, scoped gateway, rules, offline fallback, stale revision and restart passed.');
