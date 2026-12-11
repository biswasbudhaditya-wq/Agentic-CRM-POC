import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_manual_test_[a-z0-9_]+$/, 'Use the verified disposable runner.');
const base = process.env.AGENT_TEST_BASE_URL;
const origin = process.env.CRM_UI_ORIGIN;
const sql = (statement) => execFileSync(process.env.CRM_TEST_PSQL ?? 'psql',
  ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
  { encoding: 'utf8' }).trim();

async function request(path, expected, { method = 'GET', cookie, body, key, requestOrigin = origin } = {}) {
  const trace = randomUUID();
  const response = await fetch(base + path, { method, headers: {
    Origin: requestOrigin, 'X-Correlation-Id': trace,
    ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(key ? { 'Idempotency-Key': key } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  const value = await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(value)}`);
  assert.equal(response.headers.get('x-correlation-id'), trace);
  if (expected >= 400) assert.equal(value.correlationId, trace);
  if (path.startsWith('/manual/')) assert.equal(response.headers.get('cache-control'), 'no-store');
  return { value, response };
}

const owner = (await request('/session', 200, { method: 'POST' })).response.headers.get('set-cookie').split(';')[0];
const foreign = (await request('/session', 200, { method: 'POST' })).response.headers.get('set-cookie').split(';')[0];
assert.equal((await request('/manual/customers?name=Priya', 401)).value.code, 'SESSION_REQUIRED');
assert.equal((await request('/manual/customers?name=Priya&name=Sen', 400, { cookie: owner })).value.code, 'INVALID_REQUEST');
const search = (await request('/manual/customers?name=Priya%20Sen', 200, { cookie: owner })).value;
assert.ok(search.items.length >= 1 && search.items.length <= 10);
assert.ok(search.items.every((item) => item.mobileMasked.includes('*')));
const selected = search.items[0];
assert.equal((await request('/manual/customers/' + randomUUID(), 404, { cookie: owner })).value.code, 'CUSTOMER_NOT_FOUND');
const detail = (await request('/manual/customers/' + selected.id, 200, { cookie: owner })).value;
assert.equal(detail.id, selected.id);
const accounts = (await request('/manual/customers/' + selected.id + '/accounts', 200, { cookie: owner })).value;
assert.equal(accounts.items.length, 1);
assert.equal(accounts.items[0].isDefault, true);
assert.equal((await request('/manual/customers/' + selected.id + '/accounts', 404, { cookie: foreign })).value.code, 'CUSTOMER_NOT_FOUND');
const accountPath = '/manual/customers/' + selected.id + '/accounts';
const accountAttempt = { method: 'POST', cookie: owner, key: randomUUID(),
  body: { type: 'PREPAID', transactionId: randomUUID() } };
assert.equal((await request(accountPath, 403, { ...accountAttempt, requestOrigin: 'http://127.0.0.1:3999' })).value.code, 'FORBIDDEN');
assert.equal((await request(accountPath, 404, { ...accountAttempt, cookie: foreign })).value.code, 'CUSTOMER_NOT_FOUND');
assert.equal((await request(accountPath, 400, { ...accountAttempt, key: undefined })).value.code, 'INVALID_REQUEST');
assert.equal((await request(accountPath, 400, { ...accountAttempt,
  body: { ...accountAttempt.body, type: 'UNKNOWN' } })).value.code, 'INVALID_REQUEST');
const addedAccount = (await request(accountPath, 201, accountAttempt)).value;
assert.equal(addedAccount.type, 'PREPAID');
assert.match(addedAccount.accountRef, /^BA-[0-9]{6,}$/);
assert.equal(addedAccount.isDefault, false);
assert.equal(addedAccount.status, 'ACTIVE');
assert.deepEqual((await request(accountPath, 201, accountAttempt)).value, addedAccount);
assert.equal((await request(accountPath, 409, { ...accountAttempt,
  body: { ...accountAttempt.body, type: 'POSTPAID' } })).value.code, 'IDEMPOTENCY_CONFLICT');
assert.equal((await request(accountPath, 409, { ...accountAttempt, key: randomUUID() })).value.code,
  'TRANSACTION_ID_CONFLICT');
const afterAccount = (await request(accountPath, 200, { cookie: owner })).value;
assert.equal(afterAccount.items.length, 2);
assert.equal(afterAccount.items.filter((item) => item.isDefault).length, 1);
assert.equal(afterAccount.items.find((item) => item.isDefault).id, accounts.items[0].id);
assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE transaction_id = '${accountAttempt.body.transactionId}'`), '1');
assert.equal(sql(`SELECT count(*) FROM audit_events WHERE operation = 'ACCOUNT_CREATE'
  AND account_creation_transaction_id = '${accountAttempt.body.transactionId}'`), '1');
assert.equal((await request('/manual/customers?name=NO-SUCH-POC3-USER', 200, { cookie: owner })).value.items.length, 0);
assert.equal((await request('/manual/customers/' + selected.id + '/accounts', 404, { cookie: owner })).value.code, 'CUSTOMER_NOT_FOUND');
assert.equal((await request(accountPath, 404, { ...accountAttempt, key: randomUUID(),
  body: { type: 'PREPAID', transactionId: randomUUID() } })).value.code, 'CUSTOMER_NOT_FOUND');

const suffix = randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
const invalid = (await request('/manual/drafts', 200, { method: 'POST', cookie: owner,
  body: { attributes: { fullName: 'POC Incomplete', mobile: 'bad', identityRef: 'REAL-' + suffix,
    address: { line1: '1 Example Road', city: 'Example City', countryCode: '1A' } } } })).value;
assert.equal(invalid.state, 'INCOMPLETE');
assert.deepEqual(new Set(invalid.validation.fieldErrors.map((item) => item.field)),
  new Set(['mobile', 'identityRef', 'address.countryCode']));
const attributes = { fullName: 'POC Three Example', mobile: '202555' + String(randomInt(10000)).padStart(4, '0'),
  identityRef: 'DEMO-M2' + suffix, address: { line1: '1 Example Road', city: 'Example City', countryCode: 'US' } };
const original = (await request('/manual/drafts', 200, { method: 'POST', cookie: owner, body: { attributes } })).value;
assert.equal(original.state, 'READY');
assert.equal(original.validation.duplicateStatus, 'NONE');
assert.equal((await request('/manual/drafts/' + original.draftId, 403, { method: 'PATCH', cookie: owner,
  requestOrigin: 'http://127.0.0.1:3999', body: { version: original.version, attributes } })).value.code, 'FORBIDDEN');
assert.equal((await request('/manual/drafts/' + original.draftId, 404, { method: 'PATCH', cookie: foreign,
  body: { version: original.version, attributes } })).value.code, 'DRAFT_NOT_FOUND');
const changed = (await request('/manual/drafts/' + original.draftId, 200, { method: 'PATCH', cookie: owner,
  body: { version: original.version, attributes: { email: 'example@example.test' } } })).value;
assert.equal(changed.version, original.version + 1);
assert.equal(changed.attributes.email, 'example@example.test');
assert.equal((await request('/manual/drafts/' + original.draftId, 409, { method: 'PATCH', cookie: owner,
  body: { version: original.version, attributes: { email: 'stale@example.test' } } })).value.code, 'STALE_DRAFT');
const transactionId = randomUUID();
const key = randomUUID();
const confirmation = { method: 'POST', cookie: owner, key,
  body: { version: changed.version, transactionId } };
const confirmPath = '/drafts/' + original.draftId + '/confirm';
assert.equal((await request(confirmPath, 409, { ...confirmation, body: { ...confirmation.body, version: original.version } })).value.code, 'STALE_DRAFT');
const created = (await request(confirmPath, 201, confirmation)).value;
assert.equal(created.status, 'SUCCEEDED');
assert.match(created.customerRef, /^CRM-[0-9]{6,}$/);
assert.match(created.billingAccountRef, /^BA-[0-9]{6,}$/);
assert.equal(created.transactionId, transactionId);
assert.equal(created.draftVersion, changed.version);
assert.equal(created.billingAccountRef.startsWith('BA-'), true);
assert.deepEqual((await request(confirmPath, 201, confirmation)).value, created);
assert.deepEqual((await request('/transactions/' + transactionId, 200, { cookie: owner })).value, created);
assert.equal((await request('/transactions/' + transactionId, 404, { cookie: foreign })).value.code, 'TRANSACTION_NOT_FOUND');
assert.equal(sql(`SELECT count(*) FROM customers WHERE id = '${created.customerId}'`), '1');
assert.equal(sql(`SELECT count(*) || '|' || count(*) FILTER (WHERE is_default) FROM billing_accounts WHERE customer_id = '${created.customerId}'`), '1|1');

const duplicate = (await request('/manual/drafts', 200, { method: 'POST', cookie: owner,
  body: { attributes: { ...attributes, fullName: selected.fullName, mobile: '2025550194',
    identityRef: 'DEMO-M2DUP' + suffix } } })).value;
assert.equal(duplicate.validation.duplicateStatus, 'REVIEW_REQUIRED');
assert.equal(duplicate.state, 'BLOCKED');
for (const match of duplicate.validation.matches) {
  const candidate = (await request('/manual/customers/' + match.customer.id, 200, { cookie: owner })).value;
  assert.equal(candidate.id, match.customer.id);
}
const reviewed = (await request('/drafts/' + duplicate.draftId + '/duplicate-review', 200, { method: 'POST', cookie: owner,
  body: { version: duplicate.version, decision: 'DISTINCT_CUSTOMER',
    candidateIds: duplicate.validation.matches.map((match) => match.customer.id) } })).value;
assert.equal(reviewed.validation.duplicateStatus, 'RESOLVED');
assert.equal(reviewed.state, 'READY');
const changedDuplicate = (await request('/manual/drafts/' + duplicate.draftId, 200, { method: 'PATCH', cookie: owner,
  body: { version: reviewed.version, attributes: { email: 'changed@example.test' } } })).value;
assert.equal(changedDuplicate.version, reviewed.version + 1);
assert.equal(changedDuplicate.validation.duplicateStatus, 'REVIEW_REQUIRED');
const hard = (await request('/manual/drafts', 200, { method: 'POST', cookie: owner,
  body: { attributes: { ...attributes, identityRef: 'DEMO-M2' + suffix } } })).value;
assert.equal(hard.validation.duplicateStatus, 'HARD_DUPLICATE');
assert.equal(hard.state, 'BLOCKED');
console.log('P3-M2 manual gateway: model-offline search, selected account read/create, scoped replay, draft versions, duplicates, trusted confirmation and database effects passed.');
