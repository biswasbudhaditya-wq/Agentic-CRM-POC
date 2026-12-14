import { useEffect, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import type { AccountSummary, CustomerDetail } from './crmRecords';
import { getSubscription, listSubscriptions, type Subscription, type SubscriptionPage } from './subscriptionApi';
import type { WorkspaceContext } from './workspaceApi';

function date(value: string | null) {
  return value ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST' : 'Open-ended';
}
function problem(error: unknown) { return error instanceof AgentRequestError ? error.message : 'Subscription read failed.'; }

export function SubscriptionBrowser({ workspace, active, onAccounts }: {
  workspace: WorkspaceContext | null; active: boolean; onAccounts: () => void;
}) {
  const customer = workspace?.customer?.id;
  const account = workspace?.account?.id;
  const [page, setPage] = useState<SubscriptionPage | null>(null);
  const [detail, setDetail] = useState<Subscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scope = useRef(0);
  useEffect(() => {
    const current = ++scope.current;
    setPage(null); setDetail(null); setError('');
    if (!active || !customer || !account) return;
    const controller = new AbortController();
    setBusy(true);
    void listSubscriptions(customer, account, 20, undefined, controller.signal)
      .then((result) => { if (current === scope.current && !controller.signal.aborted) setPage(result); })
      .catch((cause) => { if (current === scope.current && !controller.signal.aborted) setError(problem(cause)); })
      .finally(() => { if (current === scope.current && !controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [active, customer, account]);
  if (!active || !customer || !account) return <section className="p3-card p3-live-alert">
    <h2>Select a customer and account</h2><p>Subscription reads are scoped to one billing account.</p>
    <button type="button" className="p3-secondary" onClick={onAccounts}>Open accounts</button></section>;
  async function more() {
    if (!page?.nextCursor || busy || !customer || !account) return;
    const current = scope.current;
    setBusy(true); setError('');
    try {
      const next = await listSubscriptions(customer, account, 20, page.nextCursor);
      if (current === scope.current) setPage({ items: [...page.items, ...next.items], nextCursor: next.nextCursor });
    } catch (cause) { if (current === scope.current) setError(problem(cause)); }
    finally { if (current === scope.current) setBusy(false); }
  }
  async function open(id: string) {
    if (busy || !customer || !account) return;
    const current = scope.current;
    setBusy(true); setError(''); setDetail(null);
    try { const result = await getSubscription(customer, account, id); if (current === scope.current) setDetail(result); }
    catch (cause) { if (current === scope.current) setError(problem(cause)); }
    finally { if (current === scope.current) setBusy(false); }
  }
  return <section className="p3-subscriptions" aria-label="Selected account subscriptions">
    <div className="p3-section-heading"><h2>{workspace?.account?.accountRef} subscriptions</h2>
      <button type="button" className="p3-text-action" onClick={onAccounts}>Change account</button></div>
    <p>Operational product inventory. Historical billing snapshots are shown separately in billing care.</p>
    {busy && <p role="status">Loading subscriptions…</p>}
    {error && <p className="p3-card p3-live-alert" role="alert">{error}</p>}
    {page && page.items.length === 0 && <section className="p3-card p3-live-empty">No subscriptions are recorded for this account.</section>}
    {page?.items.map((item) => <article className="p3-card p3-subscription-card" key={item.id}>
      <div><p className="p3-eyebrow">{item.productRef} · {item.status}</p><h3>{item.basePlan?.offeringRef ?? item.offeringRef}</h3>
        <p>{item.accountRef} · Active from {date(item.activeFrom)}</p>
        {item.familyGroupRef && <p>{item.familyGroupRef} · {item.familyMemberRole}</p>}</div>
      <button type="button" className="p3-secondary" onClick={() => void open(item.id)}>View assigned products</button>
    </article>)}
    {page?.nextCursor && <button type="button" className="p3-secondary" disabled={busy} onClick={() => void more()}>Load more subscriptions</button>}
    {detail && <section className="p3-card p3-subscription-detail" aria-label="Subscription detail">
      <h2>{detail.productRef}</h2><p>{detail.status} · {detail.accountRef} · catalog {detail.catalogRevision}</p>
      <p>Effective {date(detail.activeFrom)} to {date(detail.activeTo)}</p>
      {detail.familyGroupRef && <p>Family group {detail.familyGroupRef} · {detail.familyMemberRole}</p>}
      <h3>Assigned products and agreed prices</h3>
      {detail.products.map((item) => <div className="p3-subscription-product" key={item.id}>
        <strong>{item.productRef} · {item.offeringRef}</strong><span>{item.role} · {item.status}</span>
        <small>Effective {date(item.activeFrom)} to {date(item.activeTo)} · catalog {item.catalogRevision}</small>
        {item.agreedPrices.map((price) => <span key={price.chargeCode}>
          {price.chargeCode}: ₹{price.grossAmount} {price.kind === 'RECURRING' ?
            price.period === 'MONTH' ? 'per month' : 'per 30 days' : 'one-time'}
          {' '} (net ₹{price.netAmount} + tax ₹{price.taxAmount})</span>)}
      </div>)}
    </section>}
  </section>;
}

export function CustomerSubscriptionOverview({ customer, accounts, active, onAccount }: {
  customer: CustomerDetail; accounts: AccountSummary[]; active: boolean; onAccount: (id: string) => void;
}) {
  const [pages, setPages] = useState<Record<string, SubscriptionPage>>({});
  const [error, setError] = useState('');
  const accountKey = accounts.map((item) => item.id).join(':');
  useEffect(() => {
    setPages({}); setError('');
    if (!active || !accountKey) return;
    const controller = new AbortController();
    void Promise.all(accounts.map(async (account) => [account.id,
      await listSubscriptions(customer.id, account.id, 5, undefined, controller.signal)] as const))
      .then((rows) => { if (!controller.signal.aborted) setPages(Object.fromEntries(rows)); })
      .catch((cause) => { if (!controller.signal.aborted) setError(problem(cause)); });
    return () => controller.abort();
  }, [customer.id, accountKey, active]);
  const loaded = accounts.every((account) => !!pages[account.id]);
  return <section className="p3-card p3-subscription-overview" aria-label="Customer subscriptions">
    <h2>Subscriptions</h2>
    {error && <p role="alert">{error}</p>}
    {!error && !loaded && <p role="status">Loading account subscriptions…</p>}
    {loaded && accounts.map((account) => <div className="p3-subscription-account" key={account.id}>
      <h3>{account.accountRef}</h3>
      {pages[account.id].items.length === 0 ? <p>No subscriptions recorded.</p> :
        pages[account.id].items.map((item) => <p key={item.id}>
          <strong>{item.productRef}</strong> · {item.basePlan?.offeringRef ?? item.offeringRef} · {item.status}
          {item.familyGroupRef ? ` · ${item.familyGroupRef}` : ''}</p>)}
      <button type="button" className="p3-text-action" onClick={() => onAccount(account.id)}>
        {pages[account.id].nextCursor ? 'View all subscriptions' : 'Open account subscriptions'}</button>
    </div>)}
    {loaded && accounts.length === 0 && <p>No billing account is available for a subscription read.</p>}
  </section>;
}
