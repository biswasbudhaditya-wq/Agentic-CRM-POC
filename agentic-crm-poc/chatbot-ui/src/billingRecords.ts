import { isCustomerSummary, isRecord, isUuid, isVersion, type CustomerSummary } from './crmRecords';

export type BillingAccount = { id: string; accountRef: string; status: 'ACTIVE' };

export type BillingChoices =
  | { kind: 'CUSTOMER'; items: CustomerSummary[]; hasMore: boolean }
  | { kind: 'ACCOUNT'; items: BillingAccount[]; hasMore: false };

const statuses = ['NEEDS_CUSTOMER', 'NEEDS_ACCOUNT', 'LATEST_BILL', 'NO_INCREASE', 'EXPLAINED', 'PARTIAL', 'INCONCLUSIVE'] as const;
const causes = ['ROAMING_USAGE_CHANGE', 'DISCOUNT_EXPIRED', 'RECURRING_ORDER_CHANGE', 'UNVERIFIED'] as const;
const categories = ['ROAMING_USAGE', 'DISCOUNT', 'RECURRING', 'OTHER'] as const;

type Invoice = { invoiceRef: string; periodStart: string; periodEndExclusive: string; totalAmount: string };
type ChargeChange = {
  changeRef: string; category: typeof categories[number]; label: string;
  previousAmount: string; currentAmount: string; changeAmount: string;
};
type BillingComparison = {
  currency: 'INR'; previous: Invoice; current: Invoice; delta: string;
  explainedDelta: string | null; unexplainedDelta: string | null; changes: ChargeChange[];
};
type Finding = {
  changeRef: string; state: 'CONFIRMED' | 'UNVERIFIED'; causeCode: typeof causes[number];
  amount: string; evidenceRefs: string[];
};
type Evidence = { ref: string; type: string; displayRef: string; summary: string };

export type BillingResult = {
  runId: string; version: number; status: typeof statuses[number]; reason: string; correlationId: string;
  customer: CustomerSummary | null; account: BillingAccount | null; choices: BillingChoices | null;
  comparison: BillingComparison | null; findings: Finding[]; evidence: Evidence[];
  latestInvoice?: Invoice & { currency: 'INR' };
};

const isAmount = (value: unknown): value is string => typeof value === 'string' && /^-?\d{1,16}\.\d{2}$/.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const oneOf = <T extends string>(value: unknown, list: readonly T[]): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

function isAccount(value: unknown): value is BillingAccount {
  return isRecord(value) && isUuid(value.id) && isString(value.accountRef) && value.status === 'ACTIVE';
}

function isChoices(value: unknown): value is BillingChoices {
  if (!isRecord(value) || !Array.isArray(value.items) || !value.items.length) return false;
  if (value.kind === 'CUSTOMER') {
    return value.items.length <= 10 && value.items.every(isCustomerSummary) && typeof value.hasMore === 'boolean';
  }
  return value.kind === 'ACCOUNT' && value.items.length > 1 && value.items.every(isAccount) && value.hasMore === false;
}

function isInvoice(value: unknown): value is Invoice {
  return isRecord(value) && isString(value.invoiceRef) && isDate(value.periodStart) && isDate(value.periodEndExclusive) &&
    value.periodStart < value.periodEndExclusive && isAmount(value.totalAmount);
}

function isChange(value: unknown): value is ChargeChange {
  return isRecord(value) && isString(value.changeRef) && isString(value.label) && oneOf(value.category, categories) &&
    isAmount(value.previousAmount) && isAmount(value.currentAmount) && isAmount(value.changeAmount);
}

function isComparison(value: unknown): value is BillingComparison {
  return isRecord(value) && value.currency === 'INR' && isInvoice(value.previous) && isInvoice(value.current) &&
    value.previous.periodEndExclusive === value.current.periodStart && isAmount(value.delta) &&
    (value.explainedDelta === null || isAmount(value.explainedDelta)) && (value.unexplainedDelta === null || isAmount(value.unexplainedDelta)) &&
    Array.isArray(value.changes) && value.changes.length <= 25 && value.changes.every(isChange);
}

function isFinding(value: unknown): value is Finding {
  return isRecord(value) && isString(value.changeRef) && oneOf(value.causeCode, causes) && isAmount(value.amount) &&
    Array.isArray(value.evidenceRefs) && value.evidenceRefs.every(isUuid) && (
      (value.state === 'CONFIRMED' && value.causeCode !== 'UNVERIFIED' && value.evidenceRefs.length > 0) ||
      (value.state === 'UNVERIFIED' && value.causeCode === 'UNVERIFIED' && value.evidenceRefs.length === 0)
    );
}

function isEvidence(value: unknown): value is Evidence {
  return isRecord(value) && isUuid(value.ref) && isString(value.type) && isString(value.displayRef) && isString(value.summary);
}

export function isBillingResult(value: unknown): value is BillingResult {
  if (!isRecord(value)) return false;
  const { customer, account, choices, comparison, findings, evidence, status, latestInvoice } = value;
  if (!isUuid(value.runId) || !isVersion(value.version) || !isUuid(value.correlationId) || !isString(value.reason) ||
      !oneOf(status, statuses) || (customer !== null && !isCustomerSummary(customer)) ||
      (account !== null && !isAccount(account)) || (choices !== null && !isChoices(choices)) ||
      (comparison !== null && !isComparison(comparison)) ||
      !Array.isArray(findings) || !findings.every(isFinding) || !Array.isArray(evidence) || !evidence.every(isEvidence)) return false;

  if (choices && (new Set(choices.items.map(({ id }) => id)).size !== choices.items.length ||
      !((choices.kind === 'CUSTOMER' && status === 'NEEDS_CUSTOMER') || (choices.kind === 'ACCOUNT' && status === 'NEEDS_ACCOUNT')))) return false;
  if (status === 'NEEDS_ACCOUNT' && (!customer || choices?.kind !== 'ACCOUNT')) return false;
  if (status === 'LATEST_BILL') {
    return !!customer && !!account && choices === null && comparison === null && !findings.length && !evidence.length &&
      value.reason === 'LATEST_INVOICE_FOUND' && isRecord(latestInvoice) && latestInvoice.currency === 'INR' && isInvoice(latestInvoice);
  }
  if (latestInvoice !== undefined) return false;
  if (!comparison) return !findings.length && !evidence.length && oneOf(status, ['NEEDS_CUSTOMER', 'NEEDS_ACCOUNT', 'INCONCLUSIVE']);
  if (!customer || !account || choices) return false;
  const changes = new Map(comparison.changes.map((change) => [change.changeRef, change.changeAmount]));
  if (changes.size !== comparison.changes.length) return false;
  if (status === 'NO_INCREASE') return !findings.length && !evidence.length && comparison.explainedDelta === null && comparison.unexplainedDelta === null;
  if ((status !== 'PARTIAL' && status !== 'EXPLAINED') || comparison.explainedDelta === null || comparison.unexplainedDelta === null ||
      findings.length !== changes.size || new Set(findings.map(({ changeRef }) => changeRef)).size !== changes.size ||
      !findings.every((finding) => changes.get(finding.changeRef) === finding.amount)) return false;
  const sources = new Set(evidence.map(({ ref }) => ref));
  const linked = findings.flatMap(({ evidenceRefs }) => evidenceRefs);
  return new Set(linked).size === linked.length && linked.length === sources.size && sources.size === evidence.length &&
    linked.every((id) => sources.has(id)) && (status === 'EXPLAINED') === findings.every(({ state }) => state === 'CONFIRMED');
}
