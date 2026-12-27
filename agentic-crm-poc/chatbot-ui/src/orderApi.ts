import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';
import type { Configuration, Price } from './commercialApi';

export type OrderResult = { transactionId: string; orderId: string; orderRef: string;
  quoteId: string; status: 'ACKNOWLEDGED'; version: number };
export type OrderSummary = { id: string; orderRef: string; quoteId: string; status: string;
  version: number; submittedAt: string };
export type OrderTask = { id: string; taskKey: string; taskType: string; lineKey: string | null;
  state: string; version: number; prerequisites: string[] };
export type OrderDetail = OrderSummary & { quoteRef: string; customerId: string; accountId: string;
  catalogRevision: string; configurationDigest: string; configuration: Configuration; price: Price;
  items: { lineKey: string; componentKey: string; role: string; offeringId: string;
    quantity: number; status: string }[]; tasks: OrderTask[];
  history: { sequence: number; oldStatus: string | null; newStatus: string;
    reasonCode: string; occurredAt: string }[];
  attempts: { taskId: string; attemptNo: number; outcome: string; reasonCode: string | null;
    startedAt: string; endedAt: string | null }[];
  fallout: { taskId: string; reasonCode: string; evidenceRef: string; occurredAt: string }[] };
export type PendingOrder = { contextVersion: number; quoteId: string; quoteVersion: number;
  transactionId: string; key: string; customerId: string; accountId: string };
const storageKey = 'crm.pending-order';

export function readPendingOrder(): PendingOrder | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && Number.isSafeInteger(value.contextVersion) && Number.isSafeInteger(value.quoteVersion) &&
        [value.quoteId, value.transactionId, value.key, value.customerId, value.accountId].every(isUuid))
      return value as PendingOrder;
  } catch { /* Invalid or unavailable storage is treated as no recoverable request. */ }
  return null;
}
export const pendingOrderEvent = 'crm-pending-order-changed';
export function savePendingOrder(value: PendingOrder) {
  sessionStorage.setItem(storageKey, JSON.stringify(value));
  window.dispatchEvent(new Event(pendingOrderEvent));
}
export function clearPendingOrder() {
  sessionStorage.removeItem(storageKey);
  window.dispatchEvent(new Event(pendingOrderEvent));
}

async function request(path: string, method: 'GET' | 'POST' = 'GET', body?: object, key?: string): Promise<unknown> {
  let response: Response;
  let value: unknown;
  try {
    response = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    value = await response.json();
  } catch { throw new AgentRequestError('The order result is unverified. Check the saved transaction.',
    504, 'ORDER_SUBMISSION_OUTCOME_UNKNOWN'); }
  if (!response.ok) {
    const error = isRecord(value) ? value : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'The order request failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return value;
}
function result(value: unknown): OrderResult {
  if (isRecord(value) && isUuid(value.transactionId) && isUuid(value.orderId) && isUuid(value.quoteId) &&
      typeof value.orderRef === 'string' && value.status === 'ACKNOWLEDGED' &&
      Number.isSafeInteger(value.version)) return value as OrderResult;
  throw new AgentRequestError('The order result is unverified. Check the saved transaction.',
    504, 'ORDER_SUBMISSION_OUTCOME_UNKNOWN');
}
export const confirmOrder = (pending: PendingOrder) => request('/api/product-orders/confirm', 'POST', {
  contextVersion: pending.contextVersion, quoteId: pending.quoteId,
  quoteVersion: pending.quoteVersion, transactionId: pending.transactionId,
}, pending.key).then(result);
export const getOrderTransaction = (id: string) => request('/api/order-transactions/' + encodeURIComponent(id)).then(result);
export async function listOrders(cursor?: string): Promise<{ items: OrderSummary[]; nextCursor: string | null }> {
  const value = await request('/api/orders?limit=20' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
  if (isRecord(value) && Array.isArray(value.items) && value.items.every((item) =>
      isRecord(item) && isUuid(item.id) && typeof item.orderRef === 'string' && typeof item.status === 'string') &&
      (value.nextCursor === null || typeof value.nextCursor === 'string'))
    return value as { items: OrderSummary[]; nextCursor: string | null };
  throw new AgentRequestError('The order list returned invalid data.', 502);
}
export async function getOrder(id: string): Promise<OrderDetail> {
  const value = await request('/api/orders/' + encodeURIComponent(id));
  if (isRecord(value) && value.id === id && isUuid(value.customerId) && isUuid(value.accountId) &&
      typeof value.orderRef === 'string' && typeof value.status === 'string' &&
      isRecord(value.configuration) && isRecord(value.price) && Array.isArray(value.items) &&
      Array.isArray(value.tasks) && Array.isArray(value.history) && Array.isArray(value.attempts) &&
      Array.isArray(value.fallout)) return value as OrderDetail;
  throw new AgentRequestError('The order details returned invalid data.', 502);
}
