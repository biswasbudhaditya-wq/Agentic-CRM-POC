import assert from 'node:assert/strict';

const origin = process.env.CRM_TEST_UI_ORIGIN;
assert.ok(origin?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_catalog_browser_test_[a-z0-9_]+$/);
async function read(path, cookie, status = 200) {
  const response = await fetch(origin + path, { headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(8000) });
  const body = await response.json();
  assert.equal(response.status, status, `${path}: ${JSON.stringify(body)}`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return body;
}
const session = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin }, signal: AbortSignal.timeout(5000) });
assert.equal(session.status, 200);
const cookie = session.headers.get('set-cookie').split(';')[0];
assert.equal((await read('/api/catalog/offerings', undefined, 401)).code, 'SESSION_REQUIRED');
const page = await read('/api/catalog/offerings?role=BASE_PLAN&limit=2', cookie);
assert.equal(page.catalogRevision, 'CAT-DEMO-1');
assert.equal(page.items.length, 2);
assert.ok(page.nextCursor);
const detail = await read('/api/catalog/offerings/' + page.items[0].id + '?catalogRevision=CAT-DEMO-1', cookie);
assert.equal(detail.id, page.items[0].id);
const addons = await read('/api/catalog/offerings/' + page.items[0].id + '/addons?catalogRevision=CAT-DEMO-1', cookie);
assert.equal(addons.baseOfferingId, detail.id);
assert.ok(Array.isArray(addons.items));
assert.equal((await read('/api/catalog/offerings?role=BASE_PLAN&role=ADDON', cookie, 400)).code, 'INVALID_REQUEST');
assert.equal((await read('/api/catalog/offerings?catalogRevision=UNKNOWN', cookie, 404)).code, 'CATALOG_NOT_FOUND');
const retired = await read('/api/catalog/offerings?offeringRef=POST-OLD&lifecycle=RETIRED&asOf=2026-11-15', cookie);
assert.equal(retired.items[0].offeringRef, 'POST-OLD');
assert.equal(retired.items[0].lifecycle, 'RETIRED');
console.log('P3-M4 session-scoped catalog proxy and historical read passed with Ollama offline.');
