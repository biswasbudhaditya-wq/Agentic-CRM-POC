import type { AccountPage, CustomerDetail } from './crmRecords';
import type { WorkspaceContext } from './workspaceApi';

export type CustomerCardTarget = { id: string; customerRef: string; contextVersion: number };
type Reads = {
  workspace: (signal?: AbortSignal) => Promise<WorkspaceContext>;
  customer: (id: string, signal?: AbortSignal) => Promise<CustomerDetail>;
  accounts: (id: string, signal?: AbortSignal) => Promise<AccountPage>;
};

export class StaleCustomerCardError extends Error {
  constructor() { super('The customer or account changed. Ask for current customer details before opening Customer 360.'); }
}

/** Read an already selected customer without selecting again or resetting its account. */
export async function readCustomerWorkspace(target: CustomerCardTarget, original: WorkspaceContext,
  reads: Reads, signal?: AbortSignal) {
  const verify = (scope: WorkspaceContext) => {
    if (signal?.aborted) throw new DOMException('Navigation cancelled.', 'AbortError');
    if (scope.contextVersion !== target.contextVersion || scope.customer?.id !== target.id ||
      scope.customer.customerRef !== target.customerRef ||
      scope.account?.id !== original.account?.id) throw new StaleCustomerCardError();
  };
  verify(original);
  verify(await reads.workspace(signal));
  const [customer, accounts] = await Promise.all([
    reads.customer(target.id, signal), reads.accounts(target.id, signal),
  ]);
  const scope = await reads.workspace(signal);
  verify(scope);
  if (customer.id !== target.id || customer.customerRef !== target.customerRef) throw new StaleCustomerCardError();
  return { scope, customer, accounts };
}
