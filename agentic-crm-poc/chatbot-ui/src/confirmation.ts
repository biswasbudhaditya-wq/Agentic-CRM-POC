import { isRecord, isUuid, isVersion } from './crmRecords';

const storageKey = 'crm.pending-confirmation';

export type PendingConfirmation = {
  draftId: string;
  version: number;
  transactionId: string;
  key: string;
};

export function readPendingConfirmation(): PendingConfirmation | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return null;
    const { draftId, version, transactionId, key } = value;
    if (isUuid(draftId) && isVersion(version) && isUuid(transactionId) && isUuid(key)) {
      return { draftId, version, transactionId, key };
    }
  } catch {
    return null;
  }
  return null;
}

export function savePendingConfirmation(value: PendingConfirmation): void {
  sessionStorage.setItem(storageKey, JSON.stringify(value));
}

export function clearPendingConfirmation(): void {
  sessionStorage.removeItem(storageKey);
}
