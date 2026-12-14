import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const base = process.env.AGENT_TEST_BASE_URL;
const origin = 'http://127.0.0.1:3000';
assert.ok(base?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m7_gateway_test_[a-z0-9_]+$/);
function auditCount() {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql', ['-X', '-w', '-h', '127.0.0.1',
    '-d', process.env.CRM_TEST_DB, '-v', 'ON_ERROR_STOP=1', '-qAtc', 'SELECT count(*) FROM audit_events'],
  { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

async function request(method, path, cookie, body, status = 200) {
  const response = await fetch(base + path, { method, headers: {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(body !== undefined ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  const value = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(value));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return value;
}

async function openSession() {
  const response = await fetch(base + '/session', { method: 'POST', headers: { Origin: origin },
    signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

async function selectAccount(cookie) {
  const search = await request('GET', '/manual/customers?customerRef=CRM-000001', cookie);
  let workspace = await request('GET', '/workspace', cookie);
  workspace = await request('POST', '/workspace/selection', cookie,
    { contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: search.items[0].id });
  const accounts = await request('GET', `/manual/customers/${search.items[0].id}/accounts`, cookie);
  workspace = await request('POST', '/workspace/selection', cookie,
    { contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id });
  return workspace;
}

const needs = { connectionType: 'POSTPAID', allowSharedData: false,
  guaranteedLineQuotaRequired: false,
  budget: { amount: '600.00', basis: 'RECURRING', hard: true },
  lines: [{ lineKey: 'L1', dataGb: { value: 60, hard: true },
    ott: { value: 'BASIC', hard: true } }] };

assert.equal((await request('POST', '/product-advisories', null,
  { contextVersion: 0, needs }, 401)).code, 'SESSION_REQUIRED');
const cookie = await openSession();
let workspace = await selectAccount(cookie);
const contextVersion = workspace.contextVersion;
const auditBeforeAdvisory = auditCount();
assert.equal((await request('POST', '/product-advisories', cookie,
  { contextVersion, needs, message: 'both' }, 400)).code, 'INVALID_REQUEST');
const started = await request('POST', '/product-advisories', cookie, { contextVersion, needs });
assert.equal(started.status, 'READY_TO_MATCH');
assert.equal(started.executionMode, 'DETERMINISTIC');
assert.equal(started.version, 1);
assert.equal((await request('POST', `/product-advisories/${started.runId}/recommend`, cookie,
  { version: 2, contextVersion }, 409)).code, 'STALE_ADVISORY');
const matched = await request('POST', `/product-advisories/${started.runId}/recommend`, cookie,
  { version: 1, contextVersion });
assert.equal(matched.status, 'RECOMMENDED');
assert.equal(matched.candidates[0].label, 'POST-499');
assert.equal(matched.candidates[0].price.recurringTotal, '588.82');
assert.equal(matched.recommendedCandidateRef, matched.candidates[0].candidateRef);
assert.equal((await request('GET', `/product-advisories/${started.runId}`, cookie)).status, 'RECOMMENDED');
assert.equal((await request('POST', '/quotes', cookie, { contextVersion,
  advisoryRunId: started.runId, advisoryVersion: 1, needsVersion: 1,
  catalogRevision: matched.evidence.catalogRevision, configuration: { lines: [] } }, 422)).code,
  'INVALID_SELECTION');

const revised = await request('POST', `/product-advisories/${started.runId}/answers`, cookie,
  { version: 1, contextVersion, needsPatch: { budget: { amount: '500.00', basis: 'RECURRING', hard: true } } });
assert.equal(revised.version, 2);
assert.equal(revised.candidates.length, 0);
assert.equal((await request('POST', `/product-advisories/${started.runId}/recommend`, cookie,
  { version: 1, contextVersion }, 409)).code, 'STALE_ADVISORY');
assert.equal((await request('POST', '/quotes', cookie, { contextVersion,
  advisoryRunId: started.runId, advisoryVersion: 1, needsVersion: 1,
  catalogRevision: matched.evidence.catalogRevision, configuration: matched.candidates[0].configuration }, 409)).code,
  'STALE_ADVISORY');
const noMatch = await request('POST', `/product-advisories/${started.runId}/recommend`, cookie,
  { version: 2, contextVersion });
assert.equal(noMatch.status, 'NO_MATCH');
assert.equal(noMatch.recommendedCandidateRef, null);

const outage = await request('POST', '/product-advisories', cookie,
  { contextVersion, message: 'One postpaid line, 60 GB, basic OTT, ₹600 gross monthly.' });
assert.equal(outage.status, 'INCONCLUSIVE');
assert.equal(outage.reason, 'MODEL_UNAVAILABLE');
assert.equal(outage.executionMode, 'MANUAL_FALLBACK');
const confirmed = await request('POST', `/product-advisories/${outage.runId}/answers`, cookie,
  { version: 1, contextVersion, needsPatch: needs });
assert.equal(confirmed.status, 'READY_TO_MATCH');
assert.equal(confirmed.version, 2);
const fallback = await request('POST', `/product-advisories/${outage.runId}/recommend`, cookie,
  { version: 2, contextVersion });
assert.equal(fallback.status, 'RECOMMENDED');
assert.equal(fallback.executionMode, 'DETERMINISTIC');
assert.equal(fallback.candidates[0].price.firstPeriodTotal, '647.82');
assert.equal(auditCount(), auditBeforeAdvisory, 'Advisor wrote an audit event.');

const saved = await request('POST', '/quotes', cookie, { contextVersion,
  advisoryRunId: outage.runId, advisoryVersion: 2, needsVersion: 2,
  catalogRevision: fallback.evidence.catalogRevision,
  configuration: fallback.candidates[0].configuration }, 201);
assert.equal(saved.price.recurringTotal, '588.82');
assert.equal((await request('GET', `/quotes/${saved.id}`, cookie)).id, saved.id);
workspace = await request('GET', '/workspace', cookie);
assert.equal((await request('GET', `/product-advisories/${outage.runId}`, cookie)).contextVersion,
  workspace.contextVersion);
const corrected = await request('POST', `/product-advisories/${outage.runId}/answers`, cookie,
  { version: 2, contextVersion: workspace.contextVersion,
    needsPatch: { budget: { amount: '500.00', basis: 'RECURRING', hard: true } } });
assert.equal(corrected.version, 3);
assert.equal((await request('GET', `/quotes/${saved.id}`, cookie, undefined, 409)).code, 'STALE_QUOTE');

const foreignCookie = await openSession();
assert.equal((await request('GET', `/product-advisories/${outage.runId}`, foreignCookie, undefined, 404)).code,
  'ADVISORY_NOT_FOUND');
workspace = await request('POST', '/workspace/selection', cookie,
  { contextVersion: workspace.contextVersion,
    kind: 'ACCOUNT', id: workspace.account.id });
assert.equal(workspace.advisory, null);
assert.equal((await request('POST', `/product-advisories/${outage.runId}/recommend`, cookie,
  { version: 2, contextVersion }, 404)).code, 'ADVISORY_NOT_FOUND');

console.log('P3-M7 advisor gateway scope, version, quote binding, Core match, model outage and deterministic fallback passed.');
