import assert from 'node:assert/strict';

const origin = process.env.CRM_TEST_UI_ORIGIN;
assert.ok(origin?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m5_browser_test_[a-z0-9_]+$/);
async function request(method, path, cookie, body, status = 200) {
  const response = await fetch(origin + path, { method, headers: {
    ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000) });
  const value = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(value));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return value;
}
const opened = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin },
  signal: AbortSignal.timeout(5000) });
assert.equal(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
assert.equal((await request('POST', '/api/product-matches', null,
  { contextVersion: 0, needs: {} }, 401)).code, 'SESSION_REQUIRED');
const search = await request('GET', '/api/manual/customers?customerRef=CRM-000001', cookie);
assert.equal(search.items.length, 1);
const customer = search.items[0];
let workspace = await request('GET', '/api/workspace', cookie);
workspace = await request('POST', '/api/workspace/selection', cookie, {
  contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: customer.id,
});
const accounts = await request('GET', '/api/manual/customers/' + customer.id + '/accounts', cookie);
workspace = await request('POST', '/api/workspace/selection', cookie, {
  contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id,
});
const version = workspace.contextVersion;
const needs = { version: 1, connectionType: 'POSTPAID', budget: { amount: '600.00', basis: 'RECURRING', hard: true },
  allowSharedData: false, guaranteedLineQuotaRequired: false, lines: [{ lineKey: 'L1',
    dataGb: { value: 60, hard: true }, ott: { value: 'BASIC', hard: true },
    voice: { value: 'DOMESTIC_UNLIMITED', hard: true } }] };
assert.equal((await request('POST', '/api/product-matches', cookie,
  { contextVersion: version - 1, needs }, 409)).code, 'STALE_CONTEXT');
const matched = await request('POST', '/api/product-matches', cookie, { contextVersion: version, needs });
assert.equal(matched.status, 'MATCHED');
assert.equal(matched.candidates[0].label, 'POST-499');
const candidate = matched.candidates[0];
const preview = await request('POST', '/api/quote-preview', cookie, { contextVersion: version,
  catalogRevision: matched.catalogRevision, configuration: candidate.configuration });
assert.equal(preview.firstPeriodTotal, '647.82');
const quote = await request('POST', '/api/quotes', cookie, { contextVersion: version,
  catalogRevision: matched.catalogRevision, configuration: candidate.configuration, needsVersion: 1 }, 201);
assert.equal(quote.price.recurringTotal, '588.82');
assert.equal((await request('GET', '/api/quotes/' + quote.id, cookie)).quoteRef, quote.quoteRef);
workspace = await request('GET', '/api/workspace', cookie);
assert.equal(workspace.quote.id, quote.id);
assert.equal((await request('POST', '/api/product-matches', cookie,
  { contextVersion: version, needs }, 409)).code, 'STALE_CONTEXT');
const another = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin },
  signal: AbortSignal.timeout(5000) });
const foreignCookie = another.headers.get('set-cookie').split(';')[0];
assert.equal((await request('GET', '/api/quotes/' + quote.id, foreignCookie, undefined, 404)).code,
  'RESOURCE_NOT_FOUND');
console.log('P3-M5 model-offline workspace match, quote preview/create/read and session scope passed.');
