import assert from 'node:assert/strict';

const base = process.env.AGENT_TEST_BASE_URL;
const origin = 'http://127.0.0.1:3000';
assert.ok(base?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m7_gateway_live_test_[a-z0-9_]+$/);
async function call(method, path, cookie, body, status = 200) {
  const response = await fetch(base + path, { method, headers: {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(body ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000) });
  const value = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
  return value;
}
const opened = await fetch(base + '/session', { method: 'POST', headers: { Origin: origin },
  signal: AbortSignal.timeout(5000) });
assert.equal(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
const search = await call('GET', '/manual/customers?customerRef=CRM-000001', cookie);
let workspace = await call('GET', '/workspace', cookie);
workspace = await call('POST', '/workspace/selection', cookie,
  { contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: search.items[0].id });
const accounts = await call('GET', `/manual/customers/${search.items[0].id}/accounts`, cookie);
workspace = await call('POST', '/workspace/selection', cookie,
  { contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id });
const contextVersion = workspace.contextVersion;
const draft = await call('POST', '/product-advisories', cookie,
  { contextVersion, message: 'One postpaid line needs 60 GB and basic OTT, gross recurring cap ₹600 per month.' });
assert.equal(draft.status, 'NEEDS_CLARIFICATION', JSON.stringify(draft));
assert.equal(draft.executionMode, 'AI_ASSISTED');
assert.equal(draft.recommendedCandidateRef, null);
assert.equal(draft.needs.connectionType, 'POSTPAID');
assert.equal((await call('POST', `/product-advisories/${draft.runId}/recommend`, cookie,
  { version: 1, contextVersion })).status, 'NEEDS_CLARIFICATION');
const confirmed = await call('POST', `/product-advisories/${draft.runId}/answers`, cookie,
  { version: 1, contextVersion, needsPatch: { connectionType: 'POSTPAID', allowSharedData: false,
    guaranteedLineQuotaRequired: false, budget: { amount: '600.00', basis: 'RECURRING', hard: true },
    lines: [{ lineKey: 'L1', dataGb: { value: 60, hard: true },
      ott: { value: 'BASIC', hard: true } }] } });
assert.equal(confirmed.status, 'READY_TO_MATCH');
const recommendation = await call('POST', `/product-advisories/${draft.runId}/recommend`, cookie,
  { version: 2, contextVersion });
assert.equal(recommendation.status, 'RECOMMENDED');
assert.equal(recommendation.executionMode, 'AI_ASSISTED');
assert.equal(recommendation.candidates[0].price.recurringTotal, '588.82');
assert.equal(recommendation.recommendedCandidateRef, recommendation.candidates[0].candidateRef);
console.log('P3-M7 live Gemma extraction, explicit confirmation and Core-ranked advice passed.');
