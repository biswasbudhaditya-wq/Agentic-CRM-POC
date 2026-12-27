import assert from 'node:assert/strict';
import test from 'node:test';
import { readCustomerWorkspace, StaleCustomerCardError } from '../chatbot-ui/src/customerWorkspaceRead.ts';
import { workspacePath, readWorkspaceRoute } from '../chatbot-ui/src/customerRoutes.ts';

const target = { id: 'a0000000-0000-4000-8000-000000000011', customerRef: 'CRM-000011', contextVersion: 7 };
const customer = { id: target.id, customerRef: target.customerRef, fullName: 'Anil Kapoor' };
const scope = { contextVersion: 7, customer, account: { id: 'account-selected', accountRef: 'BA-000099' } };
const page = { items: [{ id: 'default-account', accountRef: 'BA-000011' }], nextCursor: 'next-page' };
function fixture(scopes = [scope, scope]) {
  const calls = [];
  return { calls, reads: {
    workspace: async () => { calls.push('workspace'); return structuredClone(scopes.shift()); },
    customer: async id => { calls.push(['customer', id]); return structuredClone(customer); },
    accounts: async id => { calls.push(['accounts', id]); return structuredClone(page); },
  } };
}

test('opens the exact selected customer with its non-default account and account pagination intact', async () => {
  const { reads, calls } = fixture();
  const result = await readCustomerWorkspace(target, scope, reads);
  assert.equal(result.customer.id, target.id);
  assert.equal(result.scope.contextVersion, 7);
  assert.equal(result.scope.account.accountRef, 'BA-000099');
  assert.equal(result.accounts.nextCursor, 'next-page');
  assert.deepEqual(calls, ['workspace', ['customer', target.id], ['accounts', target.id], 'workspace']);
  const path = workspacePath('customer', result.customer.customerRef, result.scope.customer.customerRef, result.scope.account.accountRef);
  const url = new URL(path, 'http://localhost');
  assert.equal(path, '/poc3/customers/CRM-000011?account=BA-000099');
  assert.equal(readWorkspaceRoute(url.pathname, url.search).invalid, false);
});

test('opens a selected customer without requiring an account selection', async () => {
  const original = { ...scope, account: null };
  const { reads } = fixture([original, original]);
  const result = await readCustomerWorkspace(target, original, reads);
  assert.equal(result.scope.account, null);
});

test('rejects a stale or foreign card before any request', async () => {
  for (const bad of [{ ...target, contextVersion: 6 }, { ...target, id: 'foreign' }, { ...target, customerRef: 'CRM-000022' }]) {
    const { reads, calls } = fixture();
    await assert.rejects(readCustomerWorkspace(bad, scope, reads), StaleCustomerCardError);
    assert.deepEqual(calls, []);
  }
});

test('cross-tab scope change blocks detail reads before opening', async () => {
  for (const changed of [{ ...scope, contextVersion: 8 }, { ...scope, customer: { ...customer, id: 'other' } },
    { ...scope, account: { id: 'other-account' } }]) {
    const { reads, calls } = fixture([changed]);
    await assert.rejects(readCustomerWorkspace(target, scope, reads), StaleCustomerCardError);
    assert.deepEqual(calls, ['workspace']);
  }
});

test('scope changes while profile/account reads are pending suppress navigation data', async () => {
  const { reads } = fixture([scope, { ...scope, contextVersion: 8 }]);
  await assert.rejects(readCustomerWorkspace(target, scope, reads), StaleCustomerCardError);
});

test('foreign profile response, unavailable reads and canceled navigation cannot open a customer', async () => {
  const { reads } = fixture();
  reads.customer = async () => ({ ...customer, id: 'foreign' });
  await assert.rejects(readCustomerWorkspace(target, scope, reads), StaleCustomerCardError);
  reads.workspace = async () => { throw new Error('Workspace unavailable'); };
  await assert.rejects(readCustomerWorkspace(target, scope, reads), /Workspace unavailable/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readCustomerWorkspace(target, scope, reads, controller.signal), { name: 'AbortError' });
});
