import { useEffect, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import { getInvoice, listInvoices, type FinalizedInvoice, type InvoiceDetail } from './billingInvoiceApi';
import type { WorkspaceContext } from './workspaceApi';

type Props = { workspace: WorkspaceContext | null; active: boolean; invoiceId: string | null;
  onInvoice: (id: string | null) => void; onAccounts: () => void; onExpired: (error: AgentRequestError) => void };

export function BillingInvoiceWorkspace({ workspace, active, invoiceId, onInvoice, onAccounts, onExpired }: Props) {
  const [items, setItems] = useState<FinalizedInvoice[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<InvoiceDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AgentRequestError | null>(null);
  const epoch = useRef(0);
  const scope = `${workspace?.customer?.id ?? ''}:${workspace?.account?.id ?? ''}:${workspace?.contextVersion ?? -1}`;
  const currentScope = useRef(scope); currentScope.current = scope;
  const customer = workspace?.customer?.id;
  const account = workspace?.account?.id;
  const version = workspace?.contextVersion;

  useEffect(() => {
    const current = ++epoch.current;
    const controller = new AbortController();
    setItems([]); setCursor(null); setDetail(null); setError(null); setBusy(false);
    if (active && customer && account && version !== undefined) {
      setBusy(true);
      const read = invoiceId ? getInvoice(customer, account, version, invoiceId, controller.signal)
        : listInvoices(customer, account, version, undefined, controller.signal);
      void read.then((value) => {
        if (current !== epoch.current) return;
        if (invoiceId) setDetail(value as InvoiceDetail);
        else { setItems((value as Awaited<ReturnType<typeof listInvoices>>).items);
          setCursor((value as Awaited<ReturnType<typeof listInvoices>>).nextCursor); }
      }).catch((cause) => {
        if (current === epoch.current && !controller.signal.aborted) {
          const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Invoice read failed.', 0);
          setError(problem); if (problem.status === 401) onExpired(problem);
        }
      }).finally(() => { if (current === epoch.current) setBusy(false); });
    }
    return () => { controller.abort(); epoch.current += 1; };
  }, [active, scope, invoiceId]);

  async function more() {
    if (!customer || !account || version === undefined || !cursor || busy) return;
    const started = scope;
    setBusy(true); setError(null);
    try {
      const page = await listInvoices(customer, account, version, cursor);
      if (currentScope.current !== started) return;
      setItems((old) => [...old, ...page.items]); setCursor(page.nextCursor);
    } catch (cause) {
      if (currentScope.current !== started) return;
      const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Invoice read failed.', 0);
      setError(problem); if (problem.status === 401) onExpired(problem);
    } finally { if (currentScope.current === started) setBusy(false); }
  }

  return <section className="p3-card" aria-label="Finalized invoices">
    <div className="p3-card-head"><div><p className="p3-eyebrow">READ ONLY · SYNTHETIC BILLING</p>
      <h2>{invoiceId ? 'Invoice detail' : 'Finalized invoices'}</h2>
      <p>Historical billing records are separate from newly fulfilled product orders. No payment or invoice generation occurs here.</p>
    </div></div>
    {!customer || !account ? <><p>Select a customer and billing account to view invoices.</p>
      <button type="button" className="p3-secondary" onClick={onAccounts}>Open accounts</button></> : <>
      <p>{workspace?.customer?.customerRef} · {workspace?.account?.accountRef}</p>
      {invoiceId && <button type="button" className="p3-secondary" onClick={() => onInvoice(null)}>Back to invoices</button>}
      {busy && <p role="status">Loading finalized invoices…</p>}
      {error && <div className="p3-catalog-alert" role="alert">{error.message}
        {error.correlationId && <small>Reference: {error.correlationId}</small>}</div>}
      {!invoiceId && !busy && !error && items.length === 0 && <p>No finalized invoices are recorded for this account.</p>}
      {!invoiceId && items.length > 0 && <><p><strong>Latest finalized bill:</strong> {items[0].invoiceRef} · ₹{items[0].totalAmount}</p>
        <ul className="p3-order-list">{items.map((item) => <li key={item.id}>
          <button type="button" className="p3-text-action" onClick={() => onInvoice(item.id)}>{item.invoiceRef}</button>
          <span>{item.periodStart} to {item.periodEndExclusive} (exclusive) · INR {item.totalAmount}</span>
        </li>)}</ul>
        {cursor && <button type="button" className="p3-secondary" disabled={busy} onClick={() => void more()}>Load more invoices</button>}</>}
      {invoiceId && detail && <><p><strong>{detail.invoiceRef}</strong> · FINALIZED · {detail.periodStart} to {detail.periodEndExclusive} (exclusive)</p>
        <p><strong>Total:</strong> INR {detail.totalAmount}</p>
        <h3>Signed invoice lines</h3><ul className="p3-order-list">{detail.lines.map((line) => <li key={line.id}>
          <strong>{line.label}</strong><span>{line.category.replaceAll('_', ' ')} · INR {line.amount}</span>
        </li>)}</ul></>}
    </>}
  </section>;
}
