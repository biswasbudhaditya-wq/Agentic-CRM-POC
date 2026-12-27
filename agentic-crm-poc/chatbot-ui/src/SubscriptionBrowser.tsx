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

export function SubscriptionBrowser({ workspace, active, onAccounts, selectedId, onOpen, onExpired, onNew, creationBlocked, refreshKey = 0 }: {
  workspace: WorkspaceContext | null; active: boolean; onAccounts: () => void;
  onNew?: () => void; creationBlocked?: string; refreshKey?: number;
  selectedId?: string | null; onOpen?: (id: string | null) => void; onExpired?: (error: AgentRequestError) => void;
}) {
  const customer = workspace?.customer?.id, account = workspace?.account?.id;
  const [refresh, setRefresh] = useState(0);
  const [localId, setLocalId] = useState<string | null>(null);
  const id = selectedId === undefined ? localId : selectedId;
  const [page, setPage] = useState<SubscriptionPage | null>(null);
  const [detail, setDetail] = useState<Subscription | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const scope = useRef(0);
  function fail(cause: unknown) {
    setError(problem(cause));
    if (cause instanceof AgentRequestError && cause.status === 401) onExpired?.(cause);
  }
  useEffect(() => {
    const current = ++scope.current, controller = new AbortController();
    setPage(null); setDetail(null); setError(''); setBusy(false);
    if (!active || !customer || !account) return () => { scope.current++; controller.abort(); };
    setBusy(true);
    const read = id ? getSubscription(customer, account, id, controller.signal)
      : listSubscriptions(customer, account, 20, undefined, controller.signal);
    void read.then((result) => {
      if (current !== scope.current || controller.signal.aborted) return;
      if (id) setDetail(result as Subscription); else setPage(result as SubscriptionPage);
    }).catch((cause) => { if (current === scope.current && !controller.signal.aborted) fail(cause); })
      .finally(() => { if (current === scope.current && !controller.signal.aborted) setBusy(false); });
    return () => { scope.current++; controller.abort(); };
  }, [active, customer, account, id, refreshKey, refresh]);
  if (!active || !customer || !account) return <section className="p3-card p3-live-alert">
    <h2>Select a customer and account</h2><p>Subscription reads are scoped to one billing account.</p>
    <button type="button" className="p3-secondary" onClick={onAccounts}>Open accounts</button></section>;
  async function more() {
    if (!page?.nextCursor || busy || !customer || !account) return;
    const current = scope.current; setBusy(true); setError('');
    try { const next = await listSubscriptions(customer, account, 20, page.nextCursor);
      if (current === scope.current) setPage({ items: [...page.items, ...next.items], nextCursor: next.nextCursor });
    } catch (cause) { if (current === scope.current) fail(cause); }
    finally { if (current === scope.current) setBusy(false); }
  }
  function open(next: string | null) { if (onOpen) onOpen(next); else setLocalId(next); }
  const shown = detail?.id === id ? detail : null;
  return <section className="p3-subscriptions" aria-label="Selected account subscriptions">
    <div className="p3-section-heading"><h2>{id ? 'Subscription detail' : `${workspace?.account?.accountRef} subscriptions`}</h2>
      <div className="p3-live-actions">{onNew && <button type="button" className="p3-primary" disabled={!!creationBlocked} onClick={onNew}>New subscription</button>}<button type="button" className="p3-text-action" onClick={onAccounts}>Change account</button></div></div>
    {creationBlocked && <p role="status">{creationBlocked}</p>}
    <p>Operational product inventory. Historical billing snapshots are shown separately in billing care.</p>
    {id && <button className="p3-secondary cws-back" type="button" onClick={() => open(null)}>Back to subscriptions</button>}
    <button className="p3-secondary" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Refresh subscriptions</button>
    {busy && <p role="status">Loading subscriptions…</p>}
    {error && <p className="p3-card p3-live-alert" role="alert">{error}</p>}
    {!id && page && page.items.length === 0 && <section className="p3-card p3-live-empty"><h3>No subscriptions are recorded for this account.</h3><p>Create a quotation and explicitly confirm an order. A subscription appears after successful fulfilment.</p>{onNew && <button type="button" className="p3-secondary" disabled={!!creationBlocked} onClick={onNew}>Add subscription</button>}</section>}
    {!id && page?.items.map((item) => <article className="p3-card p3-subscription-card" key={item.id}>
      <div><p className="p3-eyebrow">{item.productRef} · {item.status}</p><h3>{item.basePlan?.offeringRef ?? item.offeringRef}</h3>
        <p>{item.accountRef} · Active from {date(item.activeFrom)}</p>
        {item.familyGroupRef && <p>{item.familyGroupRef} · {item.familyMemberRole}</p>}</div>
      <button type="button" className="p3-secondary" disabled={busy} onClick={() => open(item.id)}>View assigned products</button>
    </article>)}
    {!id && page?.nextCursor && <button type="button" className="p3-secondary" disabled={busy} onClick={() => void more()}>Load more subscriptions</button>}
    {shown && <section className="p3-card p3-subscription-detail" aria-label="Subscription detail">
      <h2>{shown.productRef}</h2><p>{shown.status} · {shown.accountRef} · catalog {shown.catalogRevision}</p>
      <p>Effective {date(shown.activeFrom)} to {date(shown.activeTo)}</p>
      {shown.familyGroupRef && <p>Family group {shown.familyGroupRef} · {shown.familyMemberRole}</p>}
      <h3>Assigned products and agreed prices</h3>
      {shown.products.map((item) => <div className="p3-subscription-product" key={item.id}>
        <strong>{item.productRef} · {item.offeringRef}</strong><span>{item.role} · {item.status}</span>
        <small>Effective {date(item.activeFrom)} to {date(item.activeTo)} · catalog {shown.catalogRevision}</small>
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
