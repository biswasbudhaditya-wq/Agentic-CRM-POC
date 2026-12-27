import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type BillingCategory = 'ROAMING_USAGE' | 'DISCOUNT' | 'RECURRING' | 'OTHER';
export type BillingObjective = 'FULL_COMPARISON' | 'CATEGORY' | 'EVIDENCE_GAPS' | 'HYPOTHETICAL_EXCLUSION';
export type BillingAnalysis = {
  objective: BillingObjective; category: BillingCategory | null; mode: 'DETERMINISTIC' | 'AGENTIC';
  status: 'EXPLAINED' | 'PARTIAL' | 'INCONCLUSIVE' | 'NO_INCREASE'; reason: string;
  customerId: string; accountId: string;
  comparison: null | { previous: { invoiceRef: string; totalAmount: string; periodStart: string };
    current: { invoiceRef: string; totalAmount: string; periodStart: string }; delta: string;
    changes: { componentId: string; category: BillingCategory; label: string; changeAmount: string }[] };
  explainedDelta: string | null; unexplainedDelta: string | null;
  findings: { changeRef: string; state: 'CONFIRMED' | 'UNVERIFIED'; causeCode: string;
    amount: string; evidenceRefs: string[] }[];
  evidence: { ref: string; type: string; displayRef: string; summary: string }[];
  gaps: { changeRef: string; category: BillingCategory; amount: string; requiredSources: string[];
    outcome: string }[];
  focusChangeRefs: string[]; focusDelta: string | null; priorityChangeRefs: string[];
  hypothetical: null | { kind: 'RECORDED_CURRENT_CATEGORY_EXCLUSION'; category: BillingCategory;
    excludedCurrentAmount: string; hypotheticalCurrentTotal: string; hypotheticalDelta: string; label: string };
  executionPolicy?: 'LARGEST_SUPPORTED_FIRST_V1'; crmReads: number; modelCalls: number; correlationId: string;
};

const money = (value: unknown): value is string => typeof value === 'string' && /^-?\d+\.\d{2}$/.test(value);
const categories = ['ROAMING_USAGE', 'DISCOUNT', 'RECURRING', 'OTHER'];

export function checked(value: unknown, customer: string, account: string, objective: BillingObjective,
  category: BillingCategory | null, mode:'DETERMINISTIC'|'AGENTIC'='DETERMINISTIC'): BillingAnalysis {
  if (isRecord(value) && value.customerId === customer && value.accountId === account &&
      isUuid(value.customerId) && isUuid(value.accountId) && value.objective === objective &&
      value.category === category && value.mode === mode &&
      ['EXPLAINED', 'PARTIAL', 'INCONCLUSIVE', 'NO_INCREASE'].includes(String(value.status)) &&
      typeof value.reason === 'string' && typeof value.correlationId === 'string' &&
      (mode==='DETERMINISTIC'?value.modelCalls===0:Number.isSafeInteger(value.modelCalls)&&Number(value.modelCalls)>=0&&Number(value.modelCalls)<=8) && Number.isSafeInteger(value.crmReads) && Number(value.crmReads) <= 8 &&
      (value.explainedDelta === null || money(value.explainedDelta)) &&
      (value.unexplainedDelta === null || money(value.unexplainedDelta)) &&
      (value.focusDelta === null || money(value.focusDelta)) &&
      Array.isArray(value.findings) && value.findings.length <= 32 && value.findings.every((item) =>
        isRecord(item) && typeof item.changeRef === 'string' &&
        ['CONFIRMED', 'UNVERIFIED'].includes(String(item.state)) && typeof item.causeCode === 'string' &&
        money(item.amount) && Array.isArray(item.evidenceRefs) && item.evidenceRefs.every((ref) => typeof ref === 'string')) &&
      Array.isArray(value.evidence) && value.evidence.length <= 400 && value.evidence.every((item) =>
        isRecord(item) && typeof item.ref === 'string' && typeof item.type === 'string' &&
        typeof item.displayRef === 'string' && typeof item.summary === 'string') &&
      Array.isArray(value.gaps) && value.gaps.length <= 32 && value.gaps.every((item) =>
        isRecord(item) && typeof item.changeRef === 'string' && categories.includes(String(item.category)) &&
        money(item.amount) && Array.isArray(item.requiredSources) &&
        item.requiredSources.every((source) => typeof source === 'string') && typeof item.outcome === 'string') &&
      Array.isArray(value.focusChangeRefs) && value.focusChangeRefs.every((ref) => typeof ref === 'string') &&
      Array.isArray(value.priorityChangeRefs) && value.priorityChangeRefs.every((ref) => typeof ref === 'string') &&
      (value.comparison === null || isRecord(value.comparison) && money(value.comparison.delta) &&
        isRecord(value.comparison.previous) && isRecord(value.comparison.current) &&
        typeof value.comparison.previous.invoiceRef === 'string' && money(value.comparison.previous.totalAmount) &&
        typeof value.comparison.current.invoiceRef === 'string' && money(value.comparison.current.totalAmount) &&
        Array.isArray(value.comparison.changes) && value.comparison.changes.length <= 25 &&
        value.comparison.changes.every((change) => isRecord(change) && isUuid(change.componentId) &&
          categories.includes(String(change.category)) && typeof change.label === 'string' && money(change.changeAmount))) &&
      (value.hypothetical === null || isRecord(value.hypothetical) &&
        value.hypothetical.kind === 'RECORDED_CURRENT_CATEGORY_EXCLUSION' &&
        value.hypothetical.category === category && money(value.hypothetical.excludedCurrentAmount) &&
        money(value.hypothetical.hypotheticalCurrentTotal) && money(value.hypothetical.hypotheticalDelta) &&
        typeof value.hypothetical.label === 'string')) return value as BillingAnalysis;
  throw new AgentRequestError('The billing analysis returned invalid evidence.', 502);
}

export async function analyzeBilling(customer: string, account: string, contextVersion: number,
  objective: BillingObjective, category: BillingCategory | null, signal: AbortSignal): Promise<BillingAnalysis> {
  let response: Response; let payload: unknown;
  const timeout = AbortSignal.timeout(35000);
  try {
    response = await fetch('/api/billing-analyses', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ contextVersion, objective, ...(category ? { category } : {}) }),
      signal: AbortSignal.any([signal, timeout]) });
    payload = await response.json();
  } catch {
    throw new AgentRequestError(timeout.aborted ? 'Billing analysis timed out.' :
      'Billing analysis could not reach the CRM agent.', 0);
  }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'Billing analysis failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return checked(payload, customer, account, objective, category);
}
