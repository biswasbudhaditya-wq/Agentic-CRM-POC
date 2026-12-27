import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type Budget = { amount: string; basis: 'RECURRING' | 'FIRST_PERIOD'; hard: boolean };
export type NeedLine = { lineKey: string; dataGb: { value: number; hard: boolean };
  ott?: { value: 'NONE' | 'BASIC' | 'PREMIUM'; hard: boolean };
  roaming?: { required: boolean; zone?: 'DEMO_A'; days?: number; dataGb?: number; hard: boolean };
  voice?: { value: 'DOMESTIC_UNLIMITED'; hard: true } };
export type Needs = { version: number; connectionType: 'POSTPAID' | 'PREPAID'; budget: Budget;
  allowSharedData: boolean; guaranteedLineQuotaRequired: boolean; lines: NeedLine[] };
export type Configuration = { lines: { lineKey: string; parentOfferingId: string; baseOfferingId: string;
  addons: { offeringId: string; quantity: number }[] }[]; familyGroupRef: string | null;
  sharedDataAccepted: boolean | null; guaranteedLineQuotaRequired: boolean | null };
export type PriceComponent = { lineKey: string; componentKey: string; chargeCode: string;
  kind: 'RECURRING' | 'ONE_TIME'; netAmount: string; taxAmount: string; grossAmount: string;
  period: 'MONTH' | '30_DAYS' | null };
export type Price = { currency: 'INR'; recurringPeriod: 'MONTH' | '30_DAYS'; recurringTotal: string;
  oneTimeTotal: string; firstPeriodTotal: string; catalogRevision: string;
  configurationDigest: string; components: PriceComponent[] };
/** Compare every displayed amount and component, independent of JSON property order. */
export function samePrice(a: Price, b: Price): boolean {
  return a.currency === b.currency && a.recurringPeriod === b.recurringPeriod &&
    a.recurringTotal === b.recurringTotal && a.oneTimeTotal === b.oneTimeTotal && a.firstPeriodTotal === b.firstPeriodTotal &&
    a.catalogRevision === b.catalogRevision && a.configurationDigest === b.configurationDigest &&
    a.components.length === b.components.length && a.components.every((item, index) => {
      const other = b.components[index];
      return item.lineKey === other.lineKey && item.componentKey === other.componentKey && item.chargeCode === other.chargeCode &&
        item.kind === other.kind && item.netAmount === other.netAmount && item.taxAmount === other.taxAmount &&
        item.grossAmount === other.grossAmount && item.period === other.period;
    });
}
export type Candidate = { candidateRef: string; rank: number; configuration: Configuration;
  price: Price; verifiedBenefits: string[]; unmetPreferences: string[]; label: string };
export type MatchResult = { status: 'MATCHED' | 'NO_MATCH' | 'NEEDS_CLARIFICATION' | 'LIMIT_REACHED';
  catalogRevision: string; needsVersion: number; candidates: Candidate[]; unmetCriteria: string[]; question: string | null };
export type Quote = { id: string; quoteRef: string; version: number; customerId: string; accountId: string;
  status: 'OPEN' | 'EXPIRED' | 'CONSUMED'; configuration: Configuration; price: Price;
  catalogRevision: string; configurationDigest: string; expiresAt: string; needsVersion: number | null };

const amount = (value: unknown): value is string => typeof value === 'string' && /^\d+\.\d{2}$/.test(value);
function isPrice(value: unknown): value is Price {
  return isRecord(value) && value.currency === 'INR' && (value.recurringPeriod === 'MONTH' || value.recurringPeriod === '30_DAYS') &&
    amount(value.recurringTotal) && amount(value.oneTimeTotal) && amount(value.firstPeriodTotal) &&
    typeof value.catalogRevision === 'string' && typeof value.configurationDigest === 'string' &&
    Array.isArray(value.components) && value.components.every((item) => isRecord(item) &&
      typeof item.lineKey === 'string' && typeof item.componentKey === 'string' &&
      typeof item.chargeCode === 'string' && (item.kind === 'RECURRING' || item.kind === 'ONE_TIME') &&
      amount(item.netAmount) && amount(item.taxAmount) && amount(item.grossAmount) &&
      (item.period === null || item.period === 'MONTH' || item.period === '30_DAYS'));
}
function isConfiguration(value: unknown): value is Configuration {
  return isRecord(value) && Array.isArray(value.lines) && value.lines.length >= 1 && value.lines.length <= 4 &&
    value.lines.every((line) => isRecord(line) && typeof line.lineKey === 'string' &&
      isUuid(line.parentOfferingId) && isUuid(line.baseOfferingId) && Array.isArray(line.addons) &&
      line.addons.every((addon) => isRecord(addon) && isUuid(addon.offeringId) &&
        Number.isInteger(addon.quantity))) &&
    (value.familyGroupRef === null || typeof value.familyGroupRef === 'string') &&
    (value.sharedDataAccepted === null || typeof value.sharedDataAccepted === 'boolean') &&
    (value.guaranteedLineQuotaRequired === null || typeof value.guaranteedLineQuotaRequired === 'boolean');
}
export function isCandidate(value: unknown): value is Candidate {
  return isRecord(value) && typeof value.candidateRef === 'string' && Number.isInteger(value.rank) &&
    typeof value.label === 'string' &&
    isConfiguration(value.configuration) && isPrice(value.price) && Array.isArray(value.verifiedBenefits) &&
    value.verifiedBenefits.every((item) => typeof item === 'string') && Array.isArray(value.unmetPreferences) &&
    value.unmetPreferences.every((item) => typeof item === 'string');
}

async function request(path: string, method: 'GET' | 'POST', body?: object): Promise<unknown> {
  let response: Response;
  let value: unknown;
  try {
    response = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    value = await response.json();
  } catch { throw new AgentRequestError('The commercial request did not complete.', 0); }
  if (!response.ok) {
    const problem = isRecord(value) ? value : {};
    throw new AgentRequestError(typeof problem.message === 'string' ? problem.message : 'Commercial request failed.',
      response.status, typeof problem.code === 'string' ? problem.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return value;
}

export async function matchProducts(contextVersion: number, needs: Needs): Promise<MatchResult> {
  const value = await request('/api/product-matches', 'POST', { contextVersion, needs });
  if (isRecord(value) && ['MATCHED', 'NO_MATCH', 'NEEDS_CLARIFICATION', 'LIMIT_REACHED'].includes(String(value.status)) &&
      typeof value.catalogRevision === 'string' && value.needsVersion === needs.version &&
      Array.isArray(value.candidates) && value.candidates.every(isCandidate) &&
      Array.isArray(value.unmetCriteria) && value.unmetCriteria.every((item) => typeof item === 'string') &&
      (value.question === null || typeof value.question === 'string')) return value as MatchResult;
  throw new AgentRequestError('Matching returned invalid data.', 502);
}

export async function previewQuote(contextVersion: number, candidate: Candidate): Promise<Price> {
  const value = await request('/api/quote-preview', 'POST', { contextVersion,
    configuration: candidate.configuration, catalogRevision: candidate.price.catalogRevision });
  if (isPrice(value) && value.configurationDigest === candidate.price.configurationDigest) return value;
  throw new AgentRequestError('Quote preview changed; run matching again.', 409, 'CATALOG_CHANGED');
}

export async function createQuote(contextVersion: number, candidate: Candidate, needsVersion: number,
  advisory?: { runId: string; version: number }): Promise<Quote> {
  let value: unknown;
  try {
    value = await request('/api/quotes', 'POST', { contextVersion, configuration: candidate.configuration,
      catalogRevision: candidate.price.catalogRevision, needsVersion,
      ...(advisory ? { advisoryRunId: advisory.runId, advisoryVersion: advisory.version } : {}) });
  } catch (error) {
    if (error instanceof AgentRequestError && error.status > 0 && error.status < 500) throw error;
    throw new AgentRequestError('Quote outcome is unknown. Check the current workspace before trying again.',
      504, 'QUOTE_OUTCOME_UNKNOWN');
  }
  if (isRecord(value) && isUuid(value.id) && typeof value.quoteRef === 'string' &&
      isUuid(value.customerId) && isUuid(value.accountId) && value.status === 'OPEN' &&
      isConfiguration(value.configuration) && isPrice(value.price) &&
      value.catalogRevision === candidate.price.catalogRevision &&
      value.configurationDigest === candidate.price.configurationDigest &&
      typeof value.expiresAt === 'string' && value.needsVersion === needsVersion) return value as Quote;
  throw new AgentRequestError('Quote result is unverified. Do not retry automatically.', 504, 'QUOTE_OUTCOME_UNKNOWN');
}

export async function getQuote(id: string): Promise<Quote> {
  const value = await request('/api/quotes/' + encodeURIComponent(id), 'GET');
  if (isRecord(value) && value.id === id && typeof value.quoteRef === 'string' &&
      isUuid(value.customerId) && isUuid(value.accountId) &&
      ['OPEN', 'EXPIRED', 'CONSUMED'].includes(String(value.status)) &&
      isConfiguration(value.configuration) && isPrice(value.price) &&
      typeof value.catalogRevision === 'string' && typeof value.configurationDigest === 'string' &&
      typeof value.expiresAt === 'string') return value as Quote;
  throw new AgentRequestError('Quote returned invalid data.', 502);
}
