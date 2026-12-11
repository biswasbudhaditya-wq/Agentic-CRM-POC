import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type CatalogCharge = { chargeCode: string; kind: 'RECURRING' | 'ONE_TIME'; applicableConnectionType: 'POSTPAID' | 'PREPAID';
  netAmount: string; currency: 'INR'; period: 'MONTH' | '30_DAYS' | null; taxRateBps: number; validFrom: string; validTo: string | null };
export type CatalogOffering = { id: string; offeringRef: string; revision: number; name: string; catalogRevision: string;
  specificationRef: string; specificationRevision: number; specificationValidFrom: string; specificationValidTo: string | null;
  role: 'SUBSCRIPTION' | 'BASE_PLAN' | 'ADDON'; connectionType: 'POSTPAID' | 'PREPAID' | 'BOTH';
  lifecycle: 'ACTIVE' | 'RETIRED'; validFrom: string; validTo: string | null;
  characteristics: Record<string, unknown>; charges: CatalogCharge[] };
export type CatalogPage = { catalogRevision: string; items: CatalogOffering[]; nextCursor: string | null };
export type CatalogAddonPage = { catalogRevision: string; baseOfferingId: string;
  items: { offering: CatalogOffering; maxQuantity: number }[] };
export type CatalogFilter = { lifecycle: 'ACTIVE' | 'RETIRED' | 'ALL'; role: '' | 'SUBSCRIPTION' | 'BASE_PLAN' | 'ADDON';
  connectionType: '' | 'POSTPAID' | 'PREPAID'; asOf: string };

const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const nullableDate = (value: unknown): value is string | null => value === null || date(value);
function isCharge(value: unknown): value is CatalogCharge {
  return isRecord(value) && typeof value.chargeCode === 'string' &&
    (value.kind === 'RECURRING' || value.kind === 'ONE_TIME') &&
    (value.applicableConnectionType === 'POSTPAID' || value.applicableConnectionType === 'PREPAID') &&
    typeof value.netAmount === 'string' && /^\d+\.\d{2}$/.test(value.netAmount) && value.currency === 'INR' &&
    (value.period === 'MONTH' || value.period === '30_DAYS' || value.period === null) &&
    typeof value.taxRateBps === 'number' && date(value.validFrom) && nullableDate(value.validTo);
}
export function isOffering(value: unknown): value is CatalogOffering {
  return isRecord(value) && isUuid(value.id) && typeof value.offeringRef === 'string' &&
    typeof value.name === 'string' && Number.isInteger(value.revision) && typeof value.catalogRevision === 'string' &&
    typeof value.specificationRef === 'string' && Number.isInteger(value.specificationRevision) &&
    date(value.specificationValidFrom) && nullableDate(value.specificationValidTo) &&
    (value.role === 'SUBSCRIPTION' || value.role === 'BASE_PLAN' || value.role === 'ADDON') &&
    (value.connectionType === 'POSTPAID' || value.connectionType === 'PREPAID' || value.connectionType === 'BOTH') &&
    (value.lifecycle === 'ACTIVE' || value.lifecycle === 'RETIRED') && date(value.validFrom) &&
    nullableDate(value.validTo) && isRecord(value.characteristics) && Array.isArray(value.charges) &&
    value.charges.every(isCharge);
}

async function get(path: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch('/api/catalog/' + path, { credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) });
    payload = await response.json();
  } catch {
    throw new AgentRequestError('Could not reach the catalog service.', 0);
  }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'Catalog request failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return payload;
}

export async function listCatalog(filter: CatalogFilter, revision?: string, cursor?: string,
  offeringRef?: string, signal?: AbortSignal): Promise<CatalogPage> {
  const query = new URLSearchParams({ lifecycle: filter.lifecycle, limit: '20' });
  if (filter.role) query.set('role', filter.role);
  if (filter.connectionType) query.set('connectionType', filter.connectionType);
  if (filter.asOf) query.set('asOf', filter.asOf);
  if (revision) query.set('catalogRevision', revision);
  if (cursor) query.set('cursor', cursor);
  if (offeringRef) query.set('offeringRef', offeringRef);
  const value = await get('offerings?' + query, signal);
  if (isRecord(value) && typeof value.catalogRevision === 'string' && Array.isArray(value.items) &&
      value.items.length <= 20 && value.items.every(isOffering) &&
      (value.nextCursor === null || typeof value.nextCursor === 'string') &&
      value.items.every((item: CatalogOffering) => item.catalogRevision === value.catalogRevision)) return value as CatalogPage;
  throw new AgentRequestError('Catalog returned invalid offering data.', 502);
}

export async function catalogDetail(id: string, revision: string, signal?: AbortSignal): Promise<CatalogOffering> {
  const value = await get('offerings/' + encodeURIComponent(id) + '?catalogRevision=' + encodeURIComponent(revision), signal);
  if (isOffering(value) && value.id === id && value.catalogRevision === revision) return value;
  throw new AgentRequestError('Catalog returned invalid offering detail.', 502);
}

export async function catalogAddons(id: string, revision: string, signal?: AbortSignal): Promise<CatalogAddonPage> {
  const value = await get('offerings/' + encodeURIComponent(id) + '/addons?catalogRevision=' + encodeURIComponent(revision), signal);
  if (isRecord(value) && value.baseOfferingId === id && value.catalogRevision === revision &&
      Array.isArray(value.items) && value.items.every((item) => isRecord(item) && isOffering(item.offering) &&
        Number.isInteger(item.maxQuantity) && Number(item.maxQuantity) >= 1)) return value as CatalogAddonPage;
  throw new AgentRequestError('Catalog returned invalid compatibility data.', 502);
}
