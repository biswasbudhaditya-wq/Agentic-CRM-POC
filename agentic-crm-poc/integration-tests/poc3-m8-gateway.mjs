import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.AGENT_TEST_BASE_URL;
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m8_gateway_test_[a-z0-9_]+$/);
const origin = 'http://127.0.0.1:3000';
async function open() {
  const response = await fetch(base + '/session', { method: 'POST', headers: { Origin: origin } });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
async function call(cookie, method, path, body, expected = 200, key) {
  const response = await fetch(base + path, { method, headers: { Cookie: cookie,
    ...(method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
    ...(key ? { 'Idempotency-Key': key } : {}),
  }, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined, signal: AbortSignal.timeout(14000) });
  const result = await response.json();
  assert.equal(response.status, expected, path + ': ' + JSON.stringify(result));
  return result;
}
async function select(cookie) {
  const search = await call(cookie, 'GET', '/manual/customers?customerRef=CRM-000001');
  let workspace = await call(cookie, 'GET', '/workspace');
  workspace = await call(cookie, 'POST', '/workspace/selection',
    { contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: search.items[0].id });
  const accounts = await call(cookie, 'GET', `/manual/customers/${search.items[0].id}/accounts`);
  workspace = await call(cookie, 'POST', '/workspace/selection',
    { contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id });
  return workspace;
}
const cookie = await open();
let workspace = await select(cookie);
const needs = { version: 1, connectionType: 'POSTPAID',
  budget: { amount: '600.00', basis: 'RECURRING', hard: true },
  allowSharedData: false, guaranteedLineQuotaRequired: false,
  lines: [{ lineKey: 'L1', dataGb: { value: 60, hard: true }, ott: { value: 'BASIC', hard: true } }] };
const match = await call(cookie, 'POST', '/product-matches', { contextVersion: workspace.contextVersion, needs });
assert.equal(match.candidates[0].label, 'POST-499');
const quote = await call(cookie, 'POST', '/quotes', { contextVersion: workspace.contextVersion,
  catalogRevision: match.catalogRevision, configuration: match.candidates[0].configuration,
  needsVersion: match.needsVersion }, 201);
workspace = await call(cookie, 'GET', '/workspace');
const transactionId = randomUUID();
const key = randomUUID();
const body = { contextVersion: workspace.contextVersion, quoteId: quote.id,
  quoteVersion: quote.version, transactionId };
assert.equal((await call(cookie, 'POST', '/product-orders/confirm',
  { ...body, quoteVersion: quote.version + 1 }, 409, randomUUID())).code, 'STALE_QUOTE');
const submission = await call(cookie, 'POST', '/product-orders/confirm', body, 201, key);
assert.equal(submission.status, 'ACKNOWLEDGED');
assert.match(submission.orderRef, /^ORD-[0-9]{6,}$/);
assert.deepEqual(await call(cookie, 'GET', '/order-transactions/' + transactionId), submission);
assert.deepEqual(await call(cookie, 'POST', '/product-orders/confirm', body, 201, key), submission);
const listed = await call(cookie, 'GET', '/orders');
assert.equal(listed.items.length, 1);
assert.equal(listed.items[0].id, submission.orderId);
const detail = await call(cookie, 'GET', '/orders/' + submission.orderId);
assert.equal(detail.status, 'ACKNOWLEDGED');
assert.equal(detail.accountId, workspace.account.id);
assert.equal(detail.tasks.length, 6);
assert.ok(detail.tasks.every((task) => task.state === 'PENDING'));
const other = await open();
await select(other);
assert.equal((await call(other, 'GET', '/order-transactions/' + transactionId, undefined, 404)).code,
  'ORDER_TRANSACTION_NOT_FOUND');
assert.equal((await call(other, 'GET', '/orders/' + submission.orderId)).id, submission.orderId);
assert.equal((await call(other, 'GET', '/orders?limit=1')).items.length, 1);
console.log('P3-M8 model-offline gateway quote review, order submit/replay, transaction isolation and enquiry passed.');
