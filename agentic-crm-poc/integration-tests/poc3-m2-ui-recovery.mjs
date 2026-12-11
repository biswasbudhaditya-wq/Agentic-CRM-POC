import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_manual_test_[a-z0-9_]+$/, 'Use the verified disposable runner.');
const base = process.env.AGENT_TEST_BASE_URL;
assert.ok(base && new URL(base).port !== '8000');
const origin = process.env.CRM_UI_ORIGIN;
const require = createRequire(new URL('../chatbot-ui/package.json', import.meta.url));
const { createServer } = await import(require.resolve('vite'));
const vite = await createServer({ root: fileURLToPath(new URL('../chatbot-ui/', import.meta.url)),
  server: { middlewareMode: true, ws: false } });
const storage = new Map();
globalThis.sessionStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
const networkFetch = globalThis.fetch;
let cookie = '';
let loseResponse = false;
globalThis.fetch = async (path, options = {}) => {
  if (!String(path).startsWith('/api/')) return networkFetch(path, options);
  assert.equal(options.credentials, 'same-origin');
  const response = await networkFetch(base.slice(0, -4) + path, { ...options,
    headers: { ...options.headers, Origin: origin, Cookie: cookie } });
  if (loseResponse && path.endsWith('/accounts') && options.method === 'POST') {
    assert.equal(response.status, 201);
    await response.body.cancel();
    throw new TypeError('Simulated response loss after Core CRM commit');
  }
  return response;
};
const sql = (statement) => execFileSync(process.env.CRM_TEST_PSQL ?? 'psql',
  ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
  { encoding: 'utf8' }).trim();

try {
  const pendingStore = await vite.ssrLoadModule('/src/accountPending.ts');
  const api = await vite.ssrLoadModule('/src/traditionalApi.ts');
  const opened = await networkFetch(base + '/session', { method: 'POST', headers: { Origin: origin } });
  assert.equal(opened.status, 200);
  cookie = opened.headers.get('set-cookie').split(';')[0];
  const customer = (await api.searchCustomers({ customerRef: 'CRM-000002' })).items[0];
  assert.equal(customer.customerRef, 'CRM-000002');
  assert.equal((await api.selectManualCustomer(customer.id)).id, customer.id);
  const before = (await api.listCustomerAccounts(customer.id)).items.length;
  const pending = { customerId: customer.id, customerRef: customer.customerRef, type: 'PREPAID',
    transactionId: randomUUID(), idempotencyKey: randomUUID() };
  pendingStore.savePendingAccount(pending);
  loseResponse = true;
  await assert.rejects(api.createManualAccount(pending), { status: 0 });
  loseResponse = false;
  assert.deepEqual(pendingStore.readPendingAccount(), pending);
  assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE transaction_id = '${pending.transactionId}'`), '1');
  const account = await api.createManualAccount(pending);
  assert.equal(account.type, 'PREPAID');
  assert.equal(account.isDefault, false);
  pendingStore.clearPendingAccount();
  assert.equal(pendingStore.readPendingAccount(), null);
  const after = (await api.listCustomerAccounts(customer.id)).items;
  assert.equal(after.length, before + 1);
  assert.equal(after.filter((item) => item.isDefault).length, 1);
  assert.equal(sql(`SELECT count(*) FROM account_creation_transactions WHERE transaction_id = '${pending.transactionId}'`), '1');
  storage.set('crm.pending-account-create', '{"key":"invalid"}');
  assert.equal(pendingStore.readPendingAccount(), null);
  console.log('P3-M2 frontend account request/storage: lost response retained original identifiers; explicit replay returned one account.');
} finally {
  globalThis.fetch = networkFetch;
  await vite.close();
}
