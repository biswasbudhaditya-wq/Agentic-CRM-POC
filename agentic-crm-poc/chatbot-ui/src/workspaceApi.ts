import { AgentRequestError } from './agentApi';
import { isAccountSummary, isRecord, isUuid, type AccountSummary, type CustomerSummary } from './crmRecords';

export type WorkspaceContext = {
  contextVersion: number;
  customer: CustomerSummary | null;
  account: AccountSummary | null;
  draft: { id: string; version: number } | null;
  subscription: null;
  order: { id: string; orderRef: string; status: string; version: number; accountId: string } | null;
  quote: { id: string; quoteRef: string; version: number; status: string } | null;
  advisory: { runId: string; version: number; status: string } | null;
  allowedActions: string[];
};

export function isWorkspaceContext(value: unknown): value is WorkspaceContext {
  if (!isRecord(value) || !Number.isSafeInteger(value.contextVersion) || Number(value.contextVersion) < 0 ||
      !Array.isArray(value.allowedActions) || !value.allowedActions.every((action) => typeof action === 'string') ||
      value.subscription !== null ||
      !(value.order === null || isRecord(value.order) && isUuid(value.order.id) &&
        typeof value.order.orderRef === 'string' && typeof value.order.status === 'string' &&
        Number.isSafeInteger(value.order.version) && isUuid(value.order.accountId)) ||
      !(value.quote === null || isRecord(value.quote) && isUuid(value.quote.id) &&
        typeof value.quote.quoteRef === 'string' && Number.isSafeInteger(value.quote.version) &&
        typeof value.quote.status === 'string') ||
      !(value.advisory === null || isRecord(value.advisory) && isUuid(value.advisory.runId) &&
        Number.isSafeInteger(value.advisory.version) && typeof value.advisory.status === 'string')) return false;
  const customer = value.customer;
  const account = value.account;
  const draft = value.draft;
  return (customer === null || isRecord(customer) && isUuid(customer.id) &&
    typeof customer.customerRef === 'string' && typeof customer.fullName === 'string' &&
    typeof customer.mobileMasked === 'string') &&
    (account === null || isAccountSummary(account)) &&
    (draft === null || isRecord(draft) && isUuid(draft.id) &&
      Number.isSafeInteger(draft.version) && Number(draft.version) >= 1);
}

async function request(method: 'GET' | 'POST', body?: object, signal?: AbortSignal): Promise<WorkspaceContext> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch('/api/workspace' + (method === 'POST' ? '/selection' : ''), {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
    });
    payload = await response.json();
  } catch {
    throw new AgentRequestError('The workspace request did not complete.', 0);
  }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'The workspace request failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  if (!isWorkspaceContext(payload)) throw new AgentRequestError('The workspace returned invalid context.', 502);
  return payload;
}

export const getWorkspace = (signal?: AbortSignal) => request('GET', undefined, signal);
export const selectWorkspace = (kind: 'CUSTOMER' | 'ACCOUNT', id: string, contextVersion: number,
  signal?: AbortSignal) => request('POST', { kind, id, contextVersion }, signal);
