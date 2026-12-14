import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type AgreedPrice = { chargeCode: string; kind: 'RECURRING' | 'ONE_TIME';
  netAmount: string; taxAmount: string; grossAmount: string; currency: 'INR';
  period: 'MONTH' | '30_DAYS' | null; taxRateBps: number };
export type AssignedProduct = { id: string; productRef: string; role: 'BASE_PLAN' | 'ADDON';
  offeringRef: string; catalogRevision: string; status: string; activeFrom: string | null;
  activeTo: string | null; agreedPrices: AgreedPrice[] };
export type Subscription = { id: string; productRef: string; customerId: string; accountId: string;
  accountRef: string; status: string; version: number; activeFrom: string | null; activeTo: string | null;
  offeringRef: string; catalogRevision: string; familyGroupRef: string | null;
  familyMemberRole: 'PRIMARY' | 'MEMBER' | null; agreedPrices: AgreedPrice[];
  basePlan: AssignedProduct | null; products: AssignedProduct[] };
export type SubscriptionPage = { items: Subscription[]; nextCursor: string | null };

const money = (value: unknown) => typeof value === 'string' && /^\d+\.\d{2}$/.test(value);
function price(value: unknown): value is AgreedPrice {
  return isRecord(value) && typeof value.chargeCode === 'string' &&
    (value.kind === 'RECURRING' || value.kind === 'ONE_TIME') &&
    money(value.netAmount) && money(value.taxAmount) && money(value.grossAmount) &&
    value.currency === 'INR' && (value.period === null || value.period === 'MONTH' || value.period === '30_DAYS') &&
    Number.isInteger(value.taxRateBps);
}
function assigned(value: unknown): value is AssignedProduct {
  return isRecord(value) && isUuid(value.id) && typeof value.productRef === 'string' &&
    (value.role === 'BASE_PLAN' || value.role === 'ADDON') && typeof value.offeringRef === 'string' &&
    typeof value.catalogRevision === 'string' && typeof value.status === 'string' &&
    (value.activeFrom === null || typeof value.activeFrom === 'string') &&
    (value.activeTo === null || typeof value.activeTo === 'string') &&
    Array.isArray(value.agreedPrices) && value.agreedPrices.every(price);
}
export function isSubscription(value: unknown): value is Subscription {
  return isRecord(value) && isUuid(value.id) && typeof value.productRef === 'string' &&
    isUuid(value.customerId) && isUuid(value.accountId) && typeof value.accountRef === 'string' &&
    typeof value.status === 'string' && Number.isSafeInteger(value.version) &&
    (value.activeFrom === null || typeof value.activeFrom === 'string') &&
    (value.activeTo === null || typeof value.activeTo === 'string') &&
    typeof value.offeringRef === 'string' && typeof value.catalogRevision === 'string' &&
    (value.familyGroupRef === null || typeof value.familyGroupRef === 'string') &&
    (value.familyMemberRole === null || value.familyMemberRole === 'PRIMARY' || value.familyMemberRole === 'MEMBER') &&
    Array.isArray(value.agreedPrices) && value.agreedPrices.every(price) &&
    (value.basePlan === null || assigned(value.basePlan)) &&
    Array.isArray(value.products) && value.products.every(assigned);
}

async function read(path: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response; let payload: unknown;
  try {
    response = await fetch(path, { credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) });
    payload = await response.json();
  } catch { throw new AgentRequestError('Subscription read did not complete.', 0); }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'Subscription read failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return payload;
}
const basePath = (customer: string, account: string) => '/api/manual/customers/' + encodeURIComponent(customer) +
  '/accounts/' + encodeURIComponent(account) + '/subscriptions';
export async function listSubscriptions(customer: string, account: string, limit = 20,
  cursor?: string, signal?: AbortSignal): Promise<SubscriptionPage> {
  const params = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
  const payload = await read(basePath(customer, account) + '?' + params, signal);
  if (isRecord(payload) && Array.isArray(payload.items) && payload.items.every(isSubscription) &&
      payload.items.every((item: Subscription) => item.customerId === customer && item.accountId === account) &&
      (payload.nextCursor === null || typeof payload.nextCursor === 'string')) return payload as SubscriptionPage;
  throw new AgentRequestError('Subscription list returned invalid data.', 502);
}
export async function getSubscription(customer: string, account: string, id: string,
  signal?: AbortSignal): Promise<Subscription> {
  const payload = await read(basePath(customer, account) + '/' + encodeURIComponent(id), signal);
  if (isSubscription(payload) && payload.id === id && payload.customerId === customer && payload.accountId === account) return payload;
  throw new AgentRequestError('Subscription detail returned invalid data.', 502);
}
