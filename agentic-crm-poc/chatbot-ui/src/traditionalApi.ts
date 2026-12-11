import { AgentRequestError } from './agentApi';
import { isAccountPage, isAccountSummary, isCustomerDetail, isCustomerSearch, isDraft, isRecord,
  type AccountPage, type AccountSummary, type CustomerDetail, type CustomerSearch, type Draft } from './crmRecords';
import type { PendingAccountCreate } from './accountPending';

type Method = 'GET' | 'POST' | 'PATCH';
export type ManualAttributes = Draft['attributes'];
export type SearchCriteria = { name?: string; mobile?: string; customerRef?: string };

async function request(path: string, method: Method, body?: object, idempotencyKey?: string,
  signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(path, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
    });
    payload = await response.json();
  } catch {
    throw new AgentRequestError('Could not reach the CRM service. Check the connection and try again.', 0);
  }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'The CRM request failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return payload;
}

export async function searchCustomers(criteria: SearchCriteria, signal?: AbortSignal): Promise<CustomerSearch> {
  const query = new URLSearchParams(criteria as Record<string, string>);
  const result = await request('/api/manual/customers?' + query, 'GET', undefined, undefined, signal);
  if (isCustomerSearch(result) && result.items.length <= 10) return result;
  throw new AgentRequestError('Core CRM returned invalid search results.', 502);
}

export async function selectManualCustomer(id: string, signal?: AbortSignal): Promise<CustomerDetail> {
  const result = await request('/api/manual/customers/' + encodeURIComponent(id), 'GET', undefined, undefined, signal);
  if (isCustomerDetail(result) && result.id === id) return result;
  throw new AgentRequestError('Core CRM returned invalid customer details.', 502);
}

export async function listCustomerAccounts(id: string, cursor?: string, signal?: AbortSignal): Promise<AccountPage> {
  const query = cursor ? '?cursor=' + encodeURIComponent(cursor) : '';
  const result = await request('/api/manual/customers/' + encodeURIComponent(id) + '/accounts' + query,
    'GET', undefined, undefined, signal);
  if (isAccountPage(result)) return result;
  throw new AgentRequestError('Core CRM returned invalid billing accounts.', 502);
}

export async function createManualAccount(pending: PendingAccountCreate): Promise<AccountSummary> {
  const result = await request('/api/manual/customers/' + encodeURIComponent(pending.customerId) + '/accounts',
    'POST', { type: pending.type, transactionId: pending.transactionId }, pending.idempotencyKey);
  if (isAccountSummary(result) && result.type === pending.type && result.status === 'ACTIVE' && !result.isDefault) return result;
  throw new AgentRequestError('Core CRM returned an invalid account creation result. Keep the saved transaction reference.', 502);
}

export async function createManualDraft(attributes: ManualAttributes): Promise<Draft> {
  const result = await request('/api/manual/drafts', 'POST', { attributes });
  if (isDraft(result)) return result;
  throw new AgentRequestError('Core CRM returned an invalid registration draft.', 502);
}

export async function editManualDraft(draft: Draft, attributes: ManualAttributes): Promise<Draft> {
  const result = await request('/api/manual/drafts/' + encodeURIComponent(draft.draftId), 'PATCH',
    { version: draft.version, attributes });
  if (isDraft(result) && result.draftId === draft.draftId && result.version > draft.version) return result;
  throw new AgentRequestError('Core CRM returned an invalid updated draft.', 502);
}
