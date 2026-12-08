import {
  isCreationResult, isCustomerDetail, isCustomerSearch, isDraft, isRecord,
  type CreationResult, type CustomerDetail, type CustomerSearch, type Draft,
} from './crmRecords';
import type { PendingConfirmation } from './confirmation';
import { isBillingResult, type BillingChoices, type BillingResult } from './billingRecords';

export const MAX_MESSAGE_LENGTH = 4000;

export type ChatResult =
  | { type: 'CUSTOMER_SEARCH'; data: CustomerSearch }
  | { type: 'CUSTOMER_DETAIL'; data: CustomerDetail }
  | { type: 'REGISTRATION_DRAFT'; data: Draft }
  | { type: 'CREATION_STATUS'; data: CreationResult };

export type ChatReply = { message: string; result: ChatResult | null };

export class AgentRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly correlationId?: string,
  ) {
    super(message);
  }
}

async function request(path: string, method: 'GET' | 'POST', timeout: number, body?: object, key?: string,
  signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  let payload: unknown;
  const deadline = AbortSignal.timeout(timeout);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: requestSignal,
    });
    payload = await response.json().catch((error) => {
      if (requestSignal.aborted) throw error;
      return null;
    });
  } catch {
    if (signal && deadline.aborted) {
      throw new AgentRequestError('The billing request timed out.', 0, 'BILLING_REQUEST_TIMEOUT');
    }
    throw new AgentRequestError('Could not reach the CRM agent. Check the service and try again.', 0);
  }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(
      typeof error.message === 'string' ? error.message : 'The CRM agent could not complete the request.',
      response.status,
      typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ??
        (typeof error.correlationId === 'string' ? error.correlationId : undefined),
    );
  }
  return payload;
}

const billingPath = '/api/billing-investigations';

function checkedBillingResult(payload: unknown): BillingResult {
  if (isBillingResult(payload)) return payload;
  throw new AgentRequestError('The CRM agent returned an invalid billing result.', 502);
}

export async function startBillingInvestigation(message: string, useSelectedCustomer: boolean, signal: AbortSignal): Promise<BillingResult> {
  const result = checkedBillingResult(await request(billingPath, 'POST', 35000, { message, useSelectedCustomer }, undefined, signal));
  if (result.version === 1) return result;
  throw new AgentRequestError('The CRM agent returned an invalid billing version.', 502);
}

export async function selectBillingChoice(run: BillingResult, kind: BillingChoices['kind'], id: string,
  signal: AbortSignal): Promise<BillingResult> {
  const path = `${billingPath}/${encodeURIComponent(run.runId)}/selection`;
  const result = checkedBillingResult(await request(path, 'POST', 35000, { version: run.version, kind, id }, undefined, signal));
  if (result.runId === run.runId && result.version === run.version + 1) return result;
  throw new AgentRequestError('The CRM agent returned a different investigation.', 502);
}

export async function openSession(): Promise<void> {
  const payload = await request('/api/session', 'POST', 5000);
  if (!isRecord(payload) || payload.status !== 'ACTIVE') {
    throw new AgentRequestError('The CRM agent returned an invalid session response.', 502);
  }
}

export async function sendChat(message: string): Promise<ChatReply> {
  const payload = await request('/api/chat', 'POST', 65000, { message });
  if (isRecord(payload) && typeof payload.message === 'string') {
    const { message: reply, result } = payload;
    if (result === null) return { message: reply, result };
    if (isRecord(result)) {
      const { type, data } = result;
      if (type === 'CUSTOMER_SEARCH' && isCustomerSearch(data)) return { message: reply, result: { type, data } };
      if (type === 'CUSTOMER_DETAIL' && isCustomerDetail(data)) return { message: reply, result: { type, data } };
      if (type === 'REGISTRATION_DRAFT' && isDraft(data)) return { message: reply, result: { type, data } };
      if (type === 'CREATION_STATUS' && isCreationResult(data)) return { message: reply, result: { type, data } };
    }
  }
  throw new AgentRequestError('The CRM agent returned an invalid chat response.', 502);
}

export async function selectCustomer(id: string): Promise<CustomerDetail> {
  const payload = await request('/api/customers/' + encodeURIComponent(id), 'GET', 12000);
  if (isCustomerDetail(payload) && payload.id === id) return payload;
  throw new AgentRequestError('The CRM agent returned invalid customer details.', 502);
}

const draftPath = (id: string) => '/api/drafts/' + encodeURIComponent(id);

export async function getDraft(id: string): Promise<Draft> {
  const payload = await request(draftPath(id), 'GET', 12000);
  if (isDraft(payload) && payload.draftId === id) return payload;
  throw new AgentRequestError('The CRM agent returned an invalid draft.', 502);
}

export async function reviewDuplicates(draft: Draft): Promise<Draft> {
  const payload = await request(draftPath(draft.draftId) + '/duplicate-review', 'POST', 12000, {
    version: draft.version,
    decision: 'DISTINCT_CUSTOMER',
    candidateIds: draft.validation.matches.map(({ customer }) => customer.id),
  });
  if (isDraft(payload) && payload.draftId === draft.draftId) return payload;
  throw new AgentRequestError('The CRM agent returned an invalid draft after duplicate review.', 502);
}

function checkedCreation(payload: unknown, pending: PendingConfirmation): CreationResult {
  if (isCreationResult(payload) && payload.transactionId === pending.transactionId &&
      payload.draftId === pending.draftId && payload.draftVersion === pending.version) return payload;
  throw new AgentRequestError('The CRM agent returned an invalid confirmation result.', 502);
}

export async function confirmDraft(pending: PendingConfirmation): Promise<CreationResult> {
  return checkedCreation(await request(draftPath(pending.draftId) + '/confirm', 'POST', 15000, {
    version: pending.version,
    transactionId: pending.transactionId,
  }, pending.key), pending);
}

export async function getTransaction(pending: PendingConfirmation): Promise<CreationResult> {
  return checkedCreation(await request('/api/transactions/' + encodeURIComponent(pending.transactionId), 'GET', 12000), pending);
}
