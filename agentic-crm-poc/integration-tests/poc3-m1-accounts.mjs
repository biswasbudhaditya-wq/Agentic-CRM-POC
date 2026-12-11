import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_phase5_test_[a-z0-9_]+$/, 'Use the verified disposable runner.');
const base = process.env.CRM_API_URL;
const tool = process.env.CRM_TOOL_TOKEN;
const trusted = process.env.CRM_TRUSTED_ACTION_TOKEN;
const billing = process.env.CRM_BILLING_READ_TOKEN;
assert.ok(base && tool && trusted && billing && tool !== trusted && tool !== billing);
const owner = 'poc3-m1-' + randomUUID();
const customer = 'a0000000-0000-4000-8000-000000000001';
const otherCustomer = 'a0000000-0000-4000-8000-000000000002';
const path = `/api/customers/${customer}/accounts`;

function sql(statement) {
  return execFileSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
    { encoding: 'utf8' }).trim();
}

async function request(method, route, status, options = {}) {
  const trace = options.trace ?? randomUUID();
  const headers = { 'X-Correlation-Id': trace };
  if (options.token !== null) headers.Authorization = 'Bearer ' + (options.token ?? tool);
  if (options.session !== null) headers['X-CSR-Session'] = options.session ?? owner;
  if (options.key !== undefined) headers['Idempotency-Key'] = options.key;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + route, {
    method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(data)}`);
  assert.equal(response.headers.get('x-correlation-id'), trace);
  if (status >= 400) assert.equal(data.correlationId, trace);
  return { data, trace };
}

function accountCount() {
  return sql(`SELECT count(*) || '|' || count(*) FILTER (WHERE is_default)
    FROM billing_accounts WHERE customer_id = '${customer}'`);
}

assert.equal(accountCount(), '1|1');
assert.equal((await request('GET', path, 401, { token: null })).data.code, 'INVALID_CREDENTIALS');
assert.equal((await request('GET', path, 401, { session: null })).data.code, 'SESSION_REQUIRED');
assert.equal((await request('GET', path, 403, { token: trusted })).data.code, 'FORBIDDEN');
assert.equal((await request('GET', `/api/customers/${randomUUID()}/accounts`, 404)).data.code, 'CUSTOMER_NOT_FOUND');
assert.equal((await request('GET', '/api/customers/invalid/accounts', 400)).data.code, 'INVALID_REQUEST');

const initial = (await request('GET', path, 200)).data;
assert.deepEqual(Object.keys(initial).sort(), ['items', 'nextCursor']);
assert.equal(initial.nextCursor, null);
assert.equal(initial.items.length, 1);
assert.deepEqual(initial.items[0], {
  id: 'a0000000-0000-4000-8002-000000000001', accountRef: 'BA-000001', type: 'POSTPAID',
  status: 'ACTIVE', isDefault: true, version: 1,
});
for (const suffix of ['?limit=0', '?limit=51', '?limit=2&limit=3', '?unknown=x', '?cursor=wrong']) {
  assert.equal((await request('GET', path + suffix, 400)).data.code, 'INVALID_REQUEST');
}

const first = { type: 'PREPAID', transactionId: randomUUID() };
const firstKey = randomUUID();
assert.equal((await request('POST', path, 403, { body: first, key: firstKey })).data.code, 'FORBIDDEN');
assert.equal((await request('POST', path, 401,
  { token: null, body: first, key: firstKey })).data.code, 'INVALID_CREDENTIALS');
assert.equal((await request('POST', path, 401,
  { token: trusted, session: null, body: first, key: firstKey })).data.code, 'SESSION_REQUIRED');
for (const body of [{ type: 'OTHER', transactionId: randomUUID() },
  { type: 'PREPAID', transactionId: 'bad' },
  { ...first, isDefault: true }, {}]) {
  assert.equal((await request('POST', path, 400,
    { token: trusted, body, key: randomUUID() })).data.code, 'INVALID_REQUEST');
}
assert.equal((await request('POST', path, 400,
  { token: trusted, body: first })).data.code, 'INVALID_REQUEST');
assert.equal((await request('POST', `/api/customers/${randomUUID()}/accounts`, 404,
  { token: trusted, body: first, key: firstKey })).data.code, 'CUSTOMER_NOT_FOUND');
assert.equal(accountCount(), '1|1');

const created = await request('POST', path, 201, { token: trusted, body: first, key: firstKey });
assert.deepEqual(Object.keys(created.data).sort(), ['accountRef', 'id', 'isDefault', 'status', 'type', 'version']);
assert.equal(created.data.type, 'PREPAID');
assert.equal(created.data.status, 'ACTIVE');
assert.equal(created.data.isDefault, false);
assert.equal(created.data.version, 1);
assert.match(created.data.accountRef, /^BA-[0-9]{6,}$/);
assert.equal(accountCount(), '2|1');
assert.deepEqual((await request('POST', path, 201,
  { token: trusted, body: first, key: firstKey })).data, created.data);
assert.equal(accountCount(), '2|1');
assert.equal((await request('POST', path, 409,
  { token: trusted, body: { ...first, type: 'POSTPAID' }, key: firstKey })).data.code, 'IDEMPOTENCY_CONFLICT');
assert.equal((await request('POST', path, 409,
  { token: trusted, body: first, key: randomUUID() })).data.code, 'TRANSACTION_ID_CONFLICT');
assert.equal((await request('POST', path, 409,
  { token: trusted, session: owner + '-foreign', body: first, key: firstKey })).data.code,
  'TRANSACTION_ID_CONFLICT');
assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE transaction_id = '${first.transactionId}'`), '1');
assert.equal(sql(`SELECT count(*) FROM audit_events WHERE operation = 'ACCOUNT_CREATE'
  AND actor_ref = '${owner}' AND correlation_id = '${created.trace}'
  AND account_creation_transaction_id = '${first.transactionId}'`), '1');

const second = { type: 'POSTPAID', transactionId: randomUUID() };
const secondKey = randomUUID();
const simultaneous = await Promise.all(Array.from({ length: 3 }, () => request('POST', path, 201,
  { token: trusted, body: second, key: secondKey })));
assert.ok(simultaneous.every(({ data }) => JSON.stringify(data) === JSON.stringify(simultaneous[0].data)));
assert.equal(accountCount(), '3|1');
assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE transaction_id = '${second.transactionId}'`), '1');

const all = (await request('GET', path, 200)).data.items;
assert.equal(all.length, 3);
assert.deepEqual(all.map(({ accountRef }) => accountRef), all.map(({ accountRef }) => accountRef).sort());
const paged = [];
let cursor = null;
do {
  const page = (await request('GET', path + '?limit=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), 200)).data;
  assert.equal(page.items.length, 1);
  paged.push(page.items[0]);
  cursor = page.nextCursor;
} while (cursor);
assert.deepEqual(paged, all);
const firstPage = (await request('GET', path + '?limit=1', 200)).data;
assert.equal((await request('GET', `/api/customers/${otherCustomer}/accounts?cursor=${firstPage.nextCursor}`, 400))
  .data.code, 'INVALID_REQUEST');

const beforeBillingRead = sql("SELECT count(*) FROM audit_events WHERE operation = 'ACCOUNT_LIST'");
const billingAccounts = (await request('GET', `/api/billing/customers/${customer}/accounts`, 200,
  { token: billing })).data;
assert.deepEqual(billingAccounts.items.map(({ accountRef }) => accountRef), all.map(({ accountRef }) => accountRef));
assert.equal(sql("SELECT count(*) FROM audit_events WHERE operation = 'ACCOUNT_LIST'"), beforeBillingRead);
assert.equal(sql(`SELECT has_table_privilege('agentic_crm_billing_reader',
  'public.account_creation_transactions', 'SELECT')`), 'f');
assert.equal(sql(`SELECT has_column_privilege('agentic_crm_billing_reader',
  'public.billing_accounts', 'account_type', 'SELECT')`), 'f');

const inactive = { type: 'PREPAID', transactionId: randomUUID() };
sql(`UPDATE customers SET status = 'INACTIVE' WHERE id = '${customer}'`);
assert.equal((await request('POST', path, 409,
  { token: trusted, body: inactive, key: randomUUID() })).data.code, 'CUSTOMER_NOT_ACTIVE');
sql(`UPDATE customers SET status = 'ACTIVE' WHERE id = '${customer}'`);
assert.equal(accountCount(), '3|1');
assert.equal(sql(`SELECT count(*) FROM billing_accounts AS a
  JOIN customer_addresses AS d ON d.id = a.billing_address_id AND d.customer_id = a.customer_id
  WHERE a.customer_id = '${customer}'`), '3');
const wrongAddress = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
  ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc',
    `INSERT INTO billing_accounts (id, account_ref, customer_id, billing_address_id, is_default)
     SELECT '${randomUUID()}', 'BA-P3-M1-WRONG', '${customer}', id, false
     FROM customer_addresses WHERE customer_id = '${otherCustomer}'`], { encoding: 'utf8' });
assert.notEqual(wrongAddress.status, 0);
assert.match(wrongAddress.stderr, /violates foreign key constraint/);
assert.equal((await request('GET', `/api/customers/${customer}`, 200)).data.defaultBillingAccount.accountRef,
  'BA-000001');

const beforeRollback = accountCount();
const retryAfterRollback = { type: 'PREPAID', transactionId: randomUUID() };
const retryKey = randomUUID();
sql('REVOKE INSERT ON audit_events FROM agentic_crm_app');
const rejected = await request('POST', path, 500, { token: trusted,
  body: retryAfterRollback, key: retryKey });
assert.equal(rejected.data.code, 'INTERNAL_ERROR');
sql('GRANT INSERT ON audit_events TO agentic_crm_app');
assert.equal(accountCount(), beforeRollback);
assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE customer_id = '${customer}'`), '2');
assert.equal((await request('POST', path, 201, { token: trusted,
  body: retryAfterRollback, key: retryKey })).data.isDefault, false);
assert.equal(accountCount(), '4|1');

const lostResponse = { type: 'POSTPAID', transactionId: randomUUID() };
const lostKey = randomUUID();
const unread = await fetch(base + path, {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + trusted,
    'X-CSR-Session': owner,
    'Idempotency-Key': lostKey,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(lostResponse),
  signal: AbortSignal.timeout(8000),
});
assert.equal(unread.status, 201);
await unread.body.cancel();
const recovered = await request('POST', path, 201,
  { token: trusted, body: lostResponse, key: lostKey });
assert.equal(recovered.data.isDefault, false);
assert.equal(accountCount(), '5|1');
assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE transaction_id = '${lostResponse.transactionId}'`), '1');

console.log('P3-M1 account list/create, exact, concurrent and lost-response replay, scope, billing discovery and audit checks passed.');
