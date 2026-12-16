import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m12_invoices_test_[a-z0-9_]+$/);
const core = process.env.CRM_API_URL;
const agent = process.env.AGENT_TEST_BASE_URL;
const origin = process.env.CRM_UI_ORIGIN;
const customer31 = 'a0000000-0000-4000-8000-000000000031';
const account31 = 'a0000000-0000-4000-8002-000000000031';
const customer32 = 'a0000000-0000-4000-8000-000000000032';
const account32 = 'a0000000-0000-4000-8002-000000000032';
const customer1 = 'a0000000-0000-4000-8000-000000000001';
const account1 = 'a0000000-0000-4000-8002-000000000001';
const root = (customer, account) => `/api/billing/customers/${customer}/accounts/${account}/invoices`;
function sql(statement) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
const baseline = sql('SELECT count(*) FROM billing_invoices');
async function coreRead(path, token = process.env.CRM_BILLING_READ_TOKEN) {
  const trace = randomUUID();
  const response = await fetch(core + path, { headers: {
    Authorization: 'Bearer ' + token, 'X-CSR-Session': 'm12-invoice-test', 'X-Correlation-Id': trace,
  }, signal: AbortSignal.timeout(6000) });
  assert.equal(response.headers.get('x-correlation-id'), trace);
  return [response.status, await response.json()];
}
const [pageStatus, page] = await coreRead(root(customer31, account31) + '?limit=1');
assert.equal(pageStatus, 200);
assert.equal(page.items.length, 1);
assert.equal(page.items[0].invoiceRef, 'P2-INV-01-202610');
assert.equal(page.items[0].status, 'FINALIZED');
assert.equal(page.nextCursor, '2026-10-01');
const [secondStatus, second] = await coreRead(root(customer31, account31) + '?limit=1&cursor=' + page.nextCursor);
assert.equal(secondStatus, 200);
assert.equal(second.items[0].invoiceRef, 'P2-INV-01-202609');
assert.equal(second.nextCursor, null);
const [detailStatus, detail] = await coreRead(root(customer31, account31) + '/' + page.items[0].id);
assert.equal(detailStatus, 200);
assert.equal(detail.totalAmount, page.items[0].totalAmount);
assert.equal(detail.lines.reduce((sum, line) => sum + Number(line.amount), 0).toFixed(2), detail.totalAmount);
assert.equal((await coreRead(root(customer31, account31) + '/latest'))[0], 200);
const [, signed] = await coreRead(root(customer32, account32) + '/' +
  sql("SELECT id FROM billing_invoices WHERE billing_account_id='" + account32 + "' AND period_start='2026-09-01'"));
assert.equal(signed.lines.some((line) => line.category === 'DISCOUNT' && line.amount === '-120.00'), true);
assert.equal((await coreRead(root(customer31, account31) + '/' +
  sql("SELECT id FROM billing_invoices WHERE billing_account_id='" + account31 + "' AND status='DRAFT'")))[0], 404);
assert.deepEqual((await coreRead(root(customer1, account1)))[1], { items: [], nextCursor: null });
assert.equal((await coreRead(root(customer1, account1) + '/' + detail.id))[0], 404);
assert.equal((await coreRead(root(customer31, account1)))[0], 404);
assert.equal((await coreRead(root(customer31, account31) + '?cursor=bad'))[0], 400);
assert.equal((await coreRead(root(customer31, account31), 'invalid'))[0], 401);

const opened = await fetch(agent + '/session', { method: 'POST', headers: { Origin: origin } });
assert.equal(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
async function gateway(path, { method = 'GET', body } = {}) {
  const response = await fetch(agent + path, { method, headers: {
    Cookie: cookie, Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(6000) });
  return [response.status, await response.json()];
}
const [unscoped] = await gateway('/billing/invoices?contextVersion=0');
assert.equal(unscoped, 409);
const [, search] = await gateway('/manual/customers?customerRef=CRM-000031');
let [, workspace] = await gateway('/workspace');
[, workspace] = await gateway('/workspace/selection', { method: 'POST', body: {
  contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: search.items[0].id,
} });
const [, accounts] = await gateway('/manual/customers/' + customer31 + '/accounts');
[, workspace] = await gateway('/workspace/selection', { method: 'POST', body: {
  contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: accounts.items[0].id,
} });
assert.equal(workspace.account.id, account31);
const version = workspace.contextVersion;
const [gwStatus, gwPage] = await gateway('/billing/invoices?contextVersion=' + version + '&limit=1');
assert.equal(gwStatus, 200);
assert.equal(gwPage.items[0].id, detail.id);
assert.equal((await gateway('/billing/invoices/' + detail.id + '?contextVersion=' + version))[1].lines.length,
  detail.lines.length);
assert.equal((await gateway('/billing/invoices/' + randomUUID() + '?contextVersion=' + version))[0], 404);
assert.equal((await gateway('/billing/invoices?contextVersion=' + version + '&limit=1&limit=2'))[0], 400);
assert.equal((await gateway('/billing/invoices?contextVersion=' + version + '&cursor=bad'))[0], 400);
assert.equal((await gateway('/billing/invoices?contextVersion=' + (version - 1)))[0], 409);
assert.equal(sql('SELECT count(*) FROM billing_invoices'), baseline);
console.log('P3-M12 scoped finalized invoice list/detail, pagination, draft exclusion, empty account, and no-write checks passed.');
