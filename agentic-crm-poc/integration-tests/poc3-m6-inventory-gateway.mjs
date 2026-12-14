import assert from 'node:assert/strict';

const origin = process.env.CRM_TEST_UI_ORIGIN;
assert.ok(origin?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m6_read_test_[a-z0-9_]+$/);
async function call(path, cookie, status = 200) {
  const response = await fetch(origin + path, { headers: cookie ? { Cookie: cookie } : {},
    signal: AbortSignal.timeout(12000) });
  const body = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(body));
  return body;
}
const opened = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin } });
assert.equal(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
const search = await call('/api/manual/customers?customerRef=CRM-000001', cookie);
let workspace = await call('/api/workspace', cookie);
const selected = await fetch(origin + '/api/workspace/selection', { method: 'POST', headers: {
  Cookie: cookie, Origin: origin, 'Content-Type': 'application/json',
}, body: JSON.stringify({ contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: search.items[0].id }) });
assert.equal(selected.status, 200);
workspace = await selected.json();
const accounts = await call('/api/manual/customers/' + search.items[0].id + '/accounts', cookie);
assert.equal(accounts.items.length, 2);
const path = (account) => '/api/manual/customers/' + search.items[0].id + '/accounts/' + account + '/subscriptions';
const first = await call(path(accounts.items[0].id), cookie);
assert.equal(first.items.length, 2);
assert.equal(first.items[0].customerId, search.items[0].id);
const other = await call(path(accounts.items[1].id), cookie);
assert.equal(other.items.length, 1);
const detail = await call(path(accounts.items[0].id) + '/60000000-0000-4000-8000-000000000101', cookie);
assert.equal(detail.basePlan.agreedPrices[0].grossAmount, '554.60');
assert.equal((await call(path(accounts.items[1].id) + '/' + detail.id, cookie, 404)).code, 'RESOURCE_NOT_FOUND');
const foreign = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin } });
const foreignCookie = foreign.headers.get('set-cookie').split(';')[0];
assert.equal((await call(path(accounts.items[0].id), foreignCookie, 404)).code, 'RESOURCE_NOT_FOUND');
assert.equal((await call(path(accounts.items[0].id), null, 401)).code, 'SESSION_REQUIRED');
console.log('P3-M6 model-offline gateway subscription scope, multiple accounts and detail passed.');
