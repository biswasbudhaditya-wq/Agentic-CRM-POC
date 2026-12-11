import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
const base = process.env.AGENT_TEST_BASE_URL;
const origin = process.env.CRM_UI_ORIGIN;
assert.ok(base && origin && process.env.CRM_TEST_DB?.startsWith('agentic_crm_poc3_session_test_'));
async function request(path, { cookie, method = 'GET', body, expected = 200 } = {}) {
  const response = await fetch(base + path, { method, headers: {
    Origin: origin, ...(cookie ? { Cookie: cookie } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined });
  const payload = await response.json();
  assert.equal(response.status, expected, JSON.stringify(payload));
  return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
const original = (await request('/session', { method: 'POST' })).cookie;
const found = (await request('/manual/customers?customerRef=CRM-000001', { cookie: original })).payload;
const before = (await request('/workspace', { cookie: original })).payload;
assert.equal(before.contextVersion, 1);
await wait(1250);
assert.equal((await request('/workspace', { cookie: original, expected: 401 })).payload.code, 'SESSION_REQUIRED');
const fresh = (await request('/session', { cookie: original, method: 'POST' })).cookie;
assert.notEqual(fresh, original);
const restored = (await request('/workspace', { cookie: fresh })).payload;
assert.equal(restored.contextVersion, 0);
assert.equal(restored.customer, null);
assert.equal((await request('/workspace/selection', { cookie: fresh, method: 'POST', expected: 404,
  body: { contextVersion: 0, kind: 'CUSTOMER', id: found.items[0].id } })).payload.code, 'CUSTOMER_NOT_FOUND');
console.log('P3-M3 expired session discarded context; new session could not select a prior offer.');
