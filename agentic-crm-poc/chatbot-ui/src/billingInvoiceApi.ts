import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type FinalizedInvoice = { id: string; customerId: string; accountId: string;
  invoiceRef: string; periodStart: string; periodEndExclusive: string; status: 'FINALIZED';
  currency: 'INR'; totalAmount: string };
export type InvoiceLine = { id: string; componentId: string;
  category: 'ROAMING_USAGE' | 'DISCOUNT' | 'RECURRING' | 'OTHER'; label: string; amount: string };
export type InvoiceDetail = FinalizedInvoice & { lines: InvoiceLine[] };
export type InvoicePage = { items: FinalizedInvoice[]; nextCursor: string | null };

const money = (value: unknown): value is string => typeof value === 'string' && /^-?\d+\.\d{2}$/.test(value);
const day = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
export function isFinalizedInvoice(value: unknown, customer: string, account: string): value is FinalizedInvoice {
  return isRecord(value) && isUuid(value.id) && value.customerId === customer && value.accountId === account &&
    typeof value.invoiceRef === 'string' && day(value.periodStart) && day(value.periodEndExclusive) &&
    value.status === 'FINALIZED' && value.currency === 'INR' && money(value.totalAmount);
}
async function request(path: string, signal?: AbortSignal): Promise<unknown> {
  let response: Response; let payload: unknown;
  try {
    response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000) });
    payload = await response.json();
  } catch { throw new AgentRequestError('Invoice read did not complete.', 0); }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'Invoice read failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return payload;
}
export async function listInvoices(customer: string, account: string, version: number,
  cursor?: string, signal?: AbortSignal): Promise<InvoicePage> {
  const query = new URLSearchParams({ contextVersion: String(version), limit: '20' });
  if (cursor) query.set('cursor', cursor);
  const payload = await request('/api/billing/invoices?' + query, signal);
  if (isRecord(payload) && Array.isArray(payload.items) && payload.items.every((item) => isFinalizedInvoice(item, customer, account)) &&
      (payload.nextCursor === null || day(payload.nextCursor))) return payload as InvoicePage;
  throw new AgentRequestError('The finalized invoice list returned invalid data.', 502);
}
export async function getInvoice(customer: string, account: string, version: number, id: string,
  signal?: AbortSignal): Promise<InvoiceDetail> {
  const payload = await request('/api/billing/invoices/' + encodeURIComponent(id) +
    '?contextVersion=' + encodeURIComponent(version), signal);
  const lines = isRecord(payload) ? payload.lines : null;
  if (isFinalizedInvoice(payload, customer, account) && payload.id === id && Array.isArray(lines) &&
      lines.every((line: unknown) => isRecord(line) && isUuid(line.id) && isUuid(line.componentId) &&
        ['ROAMING_USAGE', 'DISCOUNT', 'RECURRING', 'OTHER'].includes(String(line.category)) &&
        typeof line.label === 'string' && money(line.amount))) return payload as InvoiceDetail;
  throw new AgentRequestError('The finalized invoice detail returned invalid data.', 502);
}
