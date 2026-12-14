import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const base = process.env.AGENT_TEST_BASE_URL;
const db = process.env.CRM_TEST_DB;
const origin = 'http://127.0.0.1:3000';
assert.ok(base?.startsWith('http://127.0.0.1:'));
assert.match(db ?? '', /^agentic_crm_poc3_m7_integrated_test_[a-z0-9_]+$/);
function digest() {
  const tables = ['customers', 'billing_accounts', 'audit_events', 'quotes',
    'product_inventory', 'product_offerings', 'product_offering_prices'];
  const sql = `SELECT md5(concat_ws('|', ${tables.map((table) =>
    `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text, '[]') FROM ${table} t)`).join(', ')}))`;
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', sql], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function call(path, cookie, body) {
  const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: {
    ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }),
  }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  const value = await response.json();
  assert.equal(response.status, 200, path + ': ' + JSON.stringify(value));
  return value;
}
async function scope(ref) {
  const session = await fetch(base + '/session', { method: 'POST', headers: { Origin: origin },
    signal: AbortSignal.timeout(5000) });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const search = await call('/manual/customers?customerRef=' + ref, cookie);
  let workspace = await call('/workspace', cookie);
  workspace = await call('/workspace/selection', cookie,
    { contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: search.items[0].id });
  const accounts = await call(`/manual/customers/${search.items[0].id}/accounts`, cookie);
  workspace = await call('/workspace/selection', cookie,
    { contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id });
  return { cookie, version: workspace.contextVersion };
}
const line = (key, data, ott) => ({ lineKey: key, dataGb: { value: data, hard: true },
  ...(ott ? { ott: { value: ott, hard: true } } : {}) });
const needs = (type, budget, basis, lines, family = false, quota = false) => ({ version: 1,
  connectionType: type, budget: { amount: budget, basis, hard: true },
  allowSharedData: family, guaranteedLineQuotaRequired: quota, lines });
const cases = [
  ['ADV-01', 'CRM-000001', needs('POSTPAID', '600.00', 'RECURRING', [line('L1', 60, 'BASIC')]), 'MATCHED', 'POST-499', '588.82'],
  ['ADV-02', 'CRM-000001', needs('POSTPAID', '600.00', 'FIRST_PERIOD', [line('L1', 60, 'BASIC')]), 'NO_MATCH', null, null],
  ['ADV-03', 'CRM-000001', needs('POSTPAID', '400.00', 'RECURRING', [line('L1', 15)]), 'MATCHED', 'POST-299', '352.82'],
  ['ADV-04', 'CRM-000002', needs('PREPAID', '450.00', 'RECURRING', [line('L1', 25)]), 'MATCHED', 'PRE-349', '411.82'],
  ['ADV-05', 'CRM-000001', needs('POSTPAID', '1100.00', 'RECURRING', [line('L1', 70), line('L2', 30), line('L3', 20)], true), 'MATCHED', 'FAMILY-899', '1060.82'],
  ['ADV-06', 'CRM-000001', needs('POSTPAID', '1100.00', 'RECURRING', [line('L1', 70), line('L2', 30), line('L3', 20)], false, true), 'NO_MATCH', null, null],
];
const outcomes = [];
for (const [id, customerRef, specified, status, label, amount] of cases) {
  const { cookie, version } = await scope(customerRef);
  const afterLookup = digest();
  const direct = await call('/product-matches', cookie, { contextVersion: version, needs: specified });
  const run = await call('/product-advisories', cookie,
    { contextVersion: version, needs: Object.fromEntries(Object.entries(specified).filter(([key]) => key !== 'version')) });
  const advised = await call(`/product-advisories/${run.runId}/recommend`, cookie,
    { contextVersion: version, version: run.version });
  assert.equal(direct.status, status, id + ' direct');
  assert.equal(advised.status, status === 'MATCHED' ? 'RECOMMENDED' : 'NO_MATCH', id + ' advised');
  assert.deepEqual(advised.candidates.map((candidate) => candidate.candidateRef),
    direct.candidates.map((candidate) => candidate.candidateRef), id + ' aliases');
  assert.equal(advised.candidates[0]?.label ?? null, label, id + ' label');
  assert.equal(advised.candidates[0]?.price.recurringTotal ?? null, amount, id + ' price');
  assert.equal(digest(), afterLookup, id + ' advisory business digest');
  outcomes.push({ id, directStatus: direct.status, advisorStatus: advised.status,
    candidateRef: advised.recommendedCandidateRef, priceGross: advised.candidates[0]?.price.recurringTotal ?? null,
    actualMode: advised.executionMode, passed: true });
}
console.log(JSON.stringify({ panel: 'P3-M7-integrated', started: outcomes.length,
  passed: outcomes.filter((item) => item.passed).length, outcomes }));
