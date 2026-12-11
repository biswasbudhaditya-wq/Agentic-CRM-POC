import { isRecord, isUuid } from './crmRecords';

const key = 'crm.pending-account-create';

export type PendingAccountCreate = {
  customerId: string;
  customerRef: string;
  type: 'POSTPAID' | 'PREPAID';
  transactionId: string;
  idempotencyKey: string;
};

export function readPendingAccount(): PendingAccountCreate | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    if (isUuid(value.customerId) && typeof value.customerRef === 'string' &&
        (value.type === 'POSTPAID' || value.type === 'PREPAID') &&
        isUuid(value.transactionId) && isUuid(value.idempotencyKey)) {
      return value as PendingAccountCreate;
    }
  } catch { /* An invalid storage value cannot authorize a retry. */ }
  return null;
}

export function savePendingAccount(value: PendingAccountCreate): void {
  sessionStorage.setItem(key, JSON.stringify(value));
}

export function clearPendingAccount(): void {
  sessionStorage.removeItem(key);
}
