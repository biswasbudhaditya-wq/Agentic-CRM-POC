import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const base = process.env.AGENT_TEST_BASE_URL;
const origin = process.env.CRM_UI_ORIGIN;
assert.ok(base && origin && process.env.CRM_TEST_DB?.startsWith('agentic_crm_poc3_workspace_test_'));
async function request(path, { method = 'GET', cookie, body, expected = 200 } = {}) {
  const response = await fetch(base + path, { method, headers: {
    Origin: origin, ...(cookie ? { Cookie: cookie } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  const result = await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
  return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
assert.equal((await request('/workspace', { expected: 401 })).result.code, 'SESSION_REQUIRED');
const owner = (await request('/session', { method: 'POST' })).cookie;
const other = (await request('/session', { method: 'POST' })).cookie;
let workspace = (await request('/workspace', { cookie: owner })).result;
assert.equal(workspace.contextVersion, 0);
assert.equal(workspace.customer, null);
assert.equal(workspace.account, null);
assert.equal(workspace.subscription, null);
assert.equal(workspace.order, null);
assert.equal(workspace.quote, null);
const found = (await request('/manual/customers?customerRef=CRM-000001', { cookie: owner })).result;
assert.equal(found.items.length, 1);
workspace = (await request('/workspace', { cookie: owner })).result;
assert.equal(workspace.contextVersion, 1);
assert.ok(workspace.allowedActions.includes('SELECT_CUSTOMER'));
const id = found.items[0].id;
const customerSelection = { contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id };
assert.equal((await request('/workspace/selection', { method: 'POST', cookie: other,
  body: { ...customerSelection, contextVersion: 0 }, expected: 404 })).result.code, 'CUSTOMER_NOT_FOUND');
assert.equal((await request('/workspace/selection', { method: 'POST', cookie: owner,
  body: { ...customerSelection, id: randomUUID() }, expected: 404 })).result.code, 'CUSTOMER_NOT_FOUND');
workspace = (await request('/workspace/selection', { method: 'POST', cookie: owner,
  body: customerSelection })).result;
assert.equal(workspace.contextVersion, 2);
assert.equal(workspace.customer.customerRef, 'CRM-000001');
assert.equal((await request('/workspace/selection', { method: 'POST', cookie: owner,
  body: customerSelection, expected: 409 })).result.code, 'STALE_CONTEXT');
const accounts = (await request('/manual/customers/' + id + '/accounts', { cookie: owner })).result;
assert.equal(accounts.items.length, 1);
const chosen = accounts.items.find((item) => item.accountRef === 'BA-000001');
workspace = (await request('/workspace/selection', { method: 'POST', cookie: owner,
  body: { contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: chosen.id } })).result;
assert.equal(workspace.contextVersion, 3);
assert.equal(workspace.account.accountRef, 'BA-000001');
assert.equal((await request('/chat', { method: 'POST', cookie: owner,
  body: { message: 'Summarize the selected customer' }, expected: 503 })).result.code, 'MODEL_UNAVAILABLE');
assert.equal((await request('/workspace', { cookie: owner })).result.account.accountRef, 'BA-000001');
assert.equal((await request('/workspace', { cookie: other })).result.customer, null);
assert.equal((await request('/workspace/selection', { method: 'POST', cookie: owner,
  body: { contextVersion: workspace.contextVersion, kind: 'SUBSCRIPTION', id: randomUUID() },
  expected: 409 })).result.code, 'DOMAIN_UNAVAILABLE');
const switched = (await request('/manual/customers?customerRef=CRM-000002', { cookie: owner })).result;
assert.equal(switched.items.length, 1);
workspace = (await request('/workspace', { cookie: owner })).result;
assert.equal(workspace.customer, null);
assert.equal(workspace.account, null);
assert.equal(workspace.contextVersion, 4);
console.log('P3-M3 workspace read/selection, stale version, offered scope, session isolation and switch reset passed.');
