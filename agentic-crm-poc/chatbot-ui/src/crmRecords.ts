export type Address = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
};

export type CustomerSummary = { id: string; customerRef: string; fullName: string; mobileMasked: string };
export type CustomerSearch = { items: CustomerSummary[]; hasMore: boolean };
export type AccountSummary = { id: string; accountRef: string; type: 'POSTPAID' | 'PREPAID'; status: string; isDefault: boolean; version: number };
export type AccountPage = { items: AccountSummary[]; nextCursor: string | null };
export type CustomerDetail = CustomerSummary & {
  status: string;
  email: string | null;
  address: Address | null;
  defaultBillingAccount: { id: string; accountRef: string; status: string } | null;
};

export type Draft = {
  draftId: string;
  version: number;
  state: 'INCOMPLETE' | 'READY' | 'BLOCKED' | 'COMMITTED' | 'EXPIRED' | 'CANCELLED';
  attributes: { fullName: string | null; mobile: string | null; identityRef: string | null; email: string | null; address: Address | null };
  validation: {
    missingFields: string[];
    fieldErrors: { field: string; code: string; message: string }[];
    duplicateStatus: 'NONE' | 'HARD_DUPLICATE' | 'REVIEW_REQUIRED' | 'RESOLVED';
    matches: { customer: CustomerSummary; matchedBy: string[] }[];
  };
  expiresAt: string;
};

export type CreationResult = {
  transactionId: string;
  draftId: string;
  draftVersion: number;
  status: 'SUCCEEDED';
  customerId: string;
  customerRef: string;
  billingAccountId: string;
  billingAccountRef: string;
  completedAt: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

export function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2147483647;
}

function textFields(value: Record<string, unknown>, keys: string[], nullable = false): boolean {
  return keys.every((key) => typeof value[key] === 'string' || (nullable && value[key] === null));
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function address(value: unknown): boolean {
  return value === null || (isRecord(value) &&
    textFields(value, ['line1', 'line2', 'city', 'region', 'postalCode', 'countryCode'], true));
}

export function isCustomerSummary(value: unknown): value is CustomerSummary {
  return isRecord(value) && isUuid(value.id) && textFields(value, ['customerRef', 'fullName', 'mobileMasked']);
}

export function isCustomerSearch(value: unknown): value is CustomerSearch {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isCustomerSummary) && typeof value.hasMore === 'boolean';
}

export function isAccountPage(value: unknown): value is AccountPage {
  return isRecord(value) && Array.isArray(value.items) && value.items.every(isAccountSummary) &&
    (value.nextCursor === null || typeof value.nextCursor === 'string');
}

export function isAccountSummary(value: unknown): value is AccountSummary {
  return isRecord(value) && isUuid(value.id) && typeof value.accountRef === 'string' &&
    (value.type === 'POSTPAID' || value.type === 'PREPAID') && typeof value.status === 'string' &&
    typeof value.isDefault === 'boolean' && isVersion(value.version);
}

export function isCustomerDetail(value: unknown): value is CustomerDetail {
  if (!isRecord(value)) return false;
  const { address: primary, defaultBillingAccount: account, status, email } = value;
  return isCustomerSummary(value) && address(primary) && typeof status === 'string' && (email === null || typeof email === 'string') &&
    (account === null || (isRecord(account) && isUuid(account.id) && textFields(account, ['accountRef', 'status'])));
}

export function isDraft(value: unknown): value is Draft {
  if (!isRecord(value)) return false;
  const { attributes, validation, state, expiresAt } = value;
  return isUuid(value.draftId) && isVersion(value.version) &&
    typeof state === 'string' && ['INCOMPLETE', 'READY', 'BLOCKED', 'COMMITTED', 'EXPIRED', 'CANCELLED'].includes(state) &&
    typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt)) &&
    isRecord(attributes) && textFields(attributes, ['fullName', 'mobile', 'identityRef', 'email'], true) &&
    address(attributes.address) && isRecord(validation) && strings(validation.missingFields) &&
    typeof validation.duplicateStatus === 'string' &&
    ['NONE', 'HARD_DUPLICATE', 'REVIEW_REQUIRED', 'RESOLVED'].includes(validation.duplicateStatus) &&
    Array.isArray(validation.fieldErrors) && validation.fieldErrors.every((error) =>
      isRecord(error) && textFields(error, ['field', 'code', 'message'])) &&
    Array.isArray(validation.matches) && validation.matches.every((match) =>
      isRecord(match) && isCustomerSummary(match.customer) && strings(match.matchedBy));
}

export function isCreationResult(value: unknown): value is CreationResult {
  return isRecord(value) && value.status === 'SUCCEEDED' && isVersion(value.draftVersion) &&
    isUuid(value.transactionId) && isUuid(value.draftId) && isUuid(value.customerId) && isUuid(value.billingAccountId) &&
    textFields(value, ['customerRef', 'billingAccountRef', 'completedAt']);
}
