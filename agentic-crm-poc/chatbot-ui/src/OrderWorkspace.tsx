import { useEffect, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import { getQuote, type Quote } from './commercialApi';
import { PriceView } from './CommercialWorkspace';
import { OrderDiagnosisPanel } from './OrderDiagnosisPanel';
import { clearPendingOrder, confirmOrder, getOrder, getOrderTransaction, listOrders,
  readPendingOrder, savePendingOrder, pendingOrderEvent, type OrderDetail, type OrderResult,
  type OrderSummary, type PendingOrder } from './orderApi';
import type { WorkspaceContext } from './workspaceApi';

type Props = { workspace: WorkspaceContext | null; active: boolean; quoteId: string | null;
  orderId: string | null; onOrder: (id: string) => void; onAccounts: () => void;
  onExpired: (error: AgentRequestError) => void; onBusy?: (busy: boolean) => void;
  onDetail?: (order: OrderDetail) => void; onSubscriptions?: () => void; writesBlocked?: boolean };

export function OrderWorkspace({ workspace, active, quoteId, orderId, onOrder, onAccounts, onExpired, onBusy, onDetail, onSubscriptions, writesBlocked = false }: Props) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [pending, setPending] = useState<PendingOrder | null>(readPendingOrder);
  const [canRetry, setCanRetry] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<AgentRequestError | null>(null);
  const [notice, setNotice] = useState('');
  const [clock, setClock] = useState(Date.now);
  const [reviewed, setReviewed] = useState(false);
  const [submissionVerified, setSubmissionVerified] = useState(false);
  const submitting = useRef(false), mounted = useRef(true), reads = useRef(0);
  const detailCallback = useRef(onDetail); detailCallback.current = onDetail;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; reads.current++; }; }, []);
  useEffect(() => { onBusy?.(!!busy); return () => onBusy?.(false); }, [busy, onBusy]);
  useEffect(() => {
    const update = () => { setPending(readPendingOrder()); setCanRetry(false); };
    window.addEventListener(pendingOrderEvent, update);
    return () => window.removeEventListener(pendingOrderEvent, update);
  }, []);
  function publish(value: OrderDetail) { setDetail(value); detailCallback.current?.(value); }
  const scope = `${workspace?.customer?.id ?? ''}:${workspace?.account?.id ?? ''}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;

  function fail(cause: unknown) {
    const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Order request failed.', 0);
    setError(problem);
    if (problem.status === 401) onExpired(problem);
  }
  useEffect(() => {
    let current = true;
    reads.current++; setReviewed(false); setSubmissionVerified(false); setQuote(null); setDetail(null); setOrders([]); setCursor(null); setError(null);
    if (active && quoteId) void getQuote(quoteId).then((value) => { if (current) {
      if (value.customerId !== workspace?.customer?.id || value.accountId !== workspace?.account?.id)
        throw new AgentRequestError('Select the original customer and account to read this quotation.', 409);
      setQuote(value);
    } })
      .catch((cause) => { if (current) fail(cause); });
    if (active && orderId) void getOrder(orderId).then((value) => { if (current) {
      if (value.customerId !== workspace?.customer?.id || value.accountId !== workspace?.account?.id)
        throw new AgentRequestError('The order does not belong to the selected customer and account.', 409);
      publish(value);
    } })
      .catch((cause) => { if (current) fail(cause); });
    if (active && !quoteId && !orderId && workspace?.account) void listOrders().then((page) => {
      if (current) { setOrders(page.items); setCursor(page.nextCursor); }
    }).catch((cause) => { if (current) fail(cause); });
    return () => { current = false; };
  }, [active, quoteId, orderId, scope]);
  useEffect(() => {
    if (!quote || quote.status !== 'OPEN') return;
    const remaining = Date.parse(quote.expiresAt) - Date.now();
    setClock(Date.now());
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(remaining + 50, 2147483647));
    return () => window.clearTimeout(timer);
  }, [quote]);

  function finish(result: OrderResult, attempt: PendingOrder) {
    if (result.transactionId !== attempt.transactionId || result.quoteId !== attempt.quoteId)
      throw new AgentRequestError('The returned outcome does not match the original transaction. Keep its saved request.', 504);
    if (!mounted.current || currentScope.current !== `${attempt.customerId}:${attempt.accountId}`) return;
    clearPendingOrder(); setPending(null); setCanRetry(false); setError(null); setSubmissionVerified(true); setReviewed(false);
    setNotice(`Order ${result.orderRef} acknowledged. Fulfilment is pending.`);
    onOrder(result.orderId);
  }
  async function submit(attempt: PendingOrder) {
    if (submitting.current) return;
    submitting.current = true; setBusy('Submitting order'); setError(null); setCanRetry(false);
    try { finish(await confirmOrder(attempt), attempt); }
    catch (cause) {
      if (cause instanceof AgentRequestError && cause.status === 504) {
        setNotice('Outcome unknown. Check the original transaction before retrying.');
      } else if (cause instanceof AgentRequestError && cause.status === 409 && ['STALE_QUOTE', 'CATALOG_CHANGED', 'QUOTE_EXPIRED'].includes(cause.code ?? '')) {
        clearPendingOrder(); setPending(null);
      }
      fail(cause);
    } finally { submitting.current = false; if (mounted.current) setBusy(''); }
  }
  async function start() {
    if (!quote || !workspace?.customer || !workspace.account || !active || busy || pending || !reviewed || submissionVerified || writesBlocked || submitting.current) return;
    if (quote.status !== 'OPEN' || quote.customerId !== workspace.customer.id ||
        quote.accountId !== workspace.account.id) return;
    const attempt: PendingOrder = { contextVersion: workspace.contextVersion, quoteId: quote.id,
      quoteVersion: quote.version, transactionId: crypto.randomUUID(), key: crypto.randomUUID(),
      customerId: workspace.customer.id, accountId: workspace.account.id };
    try { savePendingOrder(attempt); }
    catch { fail(new AgentRequestError('Enable browser session storage before confirming an order.', 0)); return; }
    setPending(attempt); await submit(attempt);
  }
  async function check() {
    if (!pending || busy || submitting.current) return;
    setBusy('Checking transaction'); setError(null); setCanRetry(false);
    try { finish(await getOrderTransaction(pending.transactionId), pending); }
    catch (cause) {
      if (cause instanceof AgentRequestError && cause.status === 404 &&
          cause.code === 'ORDER_TRANSACTION_NOT_FOUND') {
        const originalReview = workspace?.quote?.id === pending.quoteId;
        setCanRetry(originalReview);
        setNotice(originalReview ? 'No outcome is recorded in this session. You may retry the exact saved request.'
          : 'The original session and its current quote review are required. Keep the saved transaction; no new confirmation is allowed here.');
      } else fail(cause);
    } finally { setBusy(''); }
  }
  async function refresh() {
    if (!active || !orderId || busy) return;
    const token = ++reads.current; setBusy('Refreshing order'); setError(null);
    try {
      const latest = await getOrder(orderId);
      if (mounted.current && token === reads.current && currentScope.current === scope && latest.customerId === workspace?.customer?.id &&
          latest.accountId === workspace?.account?.id)
        publish(latest);
    } catch (cause) { if (mounted.current && token === reads.current) fail(cause); }
    finally { if (mounted.current && token === reads.current) setBusy(''); }
  }
  // Read-only polling never triggers fulfilment, and stops on terminal/held/error or scope change.
  useEffect(() => {
    if (!active || !orderId || !detail || error || busy || !['ACKNOWLEDGED', 'IN_PROGRESS'].includes(detail.status)) return;
    let current = true, timer: number;
    async function poll() {
      const token = ++reads.current;
      try {
        const latest = await getOrder(orderId!);
        if (!current || token !== reads.current || currentScope.current !== scope) return;
        if (latest.customerId !== workspace?.customer?.id || latest.accountId !== workspace?.account?.id)
          throw new AgentRequestError('Order scope changed. Reload the workspace.', 409);
        publish(latest);
        if (['ACKNOWLEDGED', 'IN_PROGRESS'].includes(latest.status)) timer = window.setTimeout(() => void poll(), 3000);
      } catch (cause) { if (current && token === reads.current) fail(cause); }
    }
    timer = window.setTimeout(() => void poll(), 3000);
    return () => { current = false; window.clearTimeout(timer); };
  }, [active, orderId, scope, detail?.status, !!error, !!busy]);
  const owned = !!quote && !!workspace?.customer && !!workspace.account &&
    quote.customerId === workspace.customer.id && quote.accountId === workspace.account.id;
  const expired = !!quote && (quote.status === 'EXPIRED' ||
    (!Number.isFinite(Date.parse(quote.expiresAt)) || Date.parse(quote.expiresAt) <= clock));
  const pendingInScope = pending?.customerId === workspace?.customer?.id &&
    pending?.accountId === workspace?.account?.id;
  const showNotice = notice && !(orderId && detail &&
    ['COMPLETED', 'HELD', 'FAILED'].includes(detail.status) &&
    notice.startsWith(`Order ${detail.orderRef} acknowledged.`));
  return <section className="p3-order" aria-label="Product orders">
    {error && <div className="p3-catalog-alert" role="alert">{error.message}
      {error.correlationId && <small>Reference: {error.correlationId}</small>}</div>}
    {showNotice && <p className="p3-catalog-alert" role="status">{notice}</p>}
    {pending && <div className="p3-card p3-order-recovery"><h2>Order confirmation to verify</h2>
      <p>Transaction {pending.transactionId}. Keep this browser session and the saved request.</p>
      {!pendingInScope && <p>Select the original customer and account before recovery.</p>}
      <button type="button" className="p3-secondary" disabled={!active || !!busy || !pendingInScope}
        onClick={() => void check()}>Check original transaction</button>
      {canRetry && <button type="button" className="p3-secondary" disabled={!active || !!busy || !pendingInScope}
        onClick={() => void submit(pending)}>Retry exact saved request</button>}</div>}
    {quoteId && <div className="p3-card p3-order-review"><p className="p3-eyebrow">ORDER REVIEW</p>
      <h2>Confirm this exact quotation</h2>
      {quote ? <><p><strong>{quote.quoteRef}</strong> · version {quote.version} · {quote.status} · expires {quote.expiresAt}</p>
        <p>Customer {workspace?.customer?.customerRef ?? quote.customerId} · Account {workspace?.account?.accountRef ?? quote.accountId}</p>
        <p>Catalog {quote.catalogRevision} · {quote.configuration.lines.length} line(s)</p>
        <ul>{quote.configuration.lines.map((line) => <li key={line.lineKey}>{line.lineKey}: base {line.baseOfferingId}, parent {line.parentOfferingId}
          {line.addons.length ? `, add-ons ${line.addons.map((addon) => `${addon.offeringId} ×${addon.quantity}`).join(', ')}` : ''}</li>)}</ul>
        <PriceView price={quote.price} />
        {!owned && <p role="alert">Select the quote's customer and billing account to confirm.</p>}
        {(quote.status !== 'OPEN' || expired) && <p role="alert">This quote is no longer open or has expired. Create a new quote to submit an order.</p>}
        <label className="cws-order-approval"><input type="checkbox" checked={reviewed}
          disabled={!active || !owned || quote.status !== 'OPEN' || expired || !!busy || !!pending || writesBlocked}
          onChange={event => setReviewed(event.target.checked)} /> I reviewed this exact customer, account, configuration and all charges.</label>
        {workspace?.quote?.id !== quote.id && <p role="alert">This is not the current quote review. Prepare a fresh quote.</p>}
        <button type="button" className="p3-primary" disabled={submissionVerified || !reviewed || writesBlocked || workspace?.quote?.id !== quote.id || !active || !owned || quote.status !== 'OPEN' || expired || !!busy || !!pending}
          onClick={() => void start()}>Confirm and submit product order</button>
        <p>Submission acknowledges an order. Products and services remain inactive until fulfilment.</p></> : <p>Loading quotation…</p>}</div>}
    {!quoteId && !orderId && <div className="p3-card"><h2>Orders in this account</h2>
      {!workspace?.account ? <><p>Select a customer and account to view orders.</p><button className="p3-secondary" onClick={onAccounts}>Open accounts</button></>
        : orders.length ? <><ul className="p3-order-list">{orders.map((item) => <li key={item.id}>
          <button className="p3-text-action" onClick={() => onOrder(item.id)}>{item.orderRef}</button>
          <span>{item.status} · {new Date(item.submittedAt).toLocaleString()}</span></li>)}</ul>
          {cursor && <button className="p3-secondary" disabled={!!busy} onClick={() => {
            setBusy('Loading orders'); void listOrders(cursor).then((page) => {
              setOrders((previous) => [...previous, ...page.items]); setCursor(page.nextCursor);
            }).catch(fail).finally(() => setBusy(''));
          }}>Load more</button>}</> : <p>No product orders are recorded for this account.</p>}</div>}
    {orderId && <div className="p3-card p3-order-detail"><p className="p3-eyebrow">ORDER STATUS</p>
      <h2>{detail?.orderRef ?? 'Loading order…'}</h2>
      <button type="button" className="p3-secondary" disabled={!active || !!busy}
        onClick={() => void refresh()}>Refresh status</button>
      {detail && <><p><strong>{detail.status}</strong> · submitted {new Date(detail.submittedAt).toLocaleString()}</p>
        <p>From quote {detail.quoteRef} · catalog {detail.catalogRevision}</p>
        <PriceView price={detail.price} />
        <h3>Captured items</h3><ul>{detail.items.map((item) => <li key={item.lineKey + item.componentKey}>
          {item.lineKey} · {item.role} · {item.offeringId} · {item.status}</li>)}</ul>
        <h3>Fulfilment timeline</h3><ol>{[...detail.tasks].sort((a, b) =>
          ['VALIDATE', 'RESERVE_MSISDN', 'RESERVE_SIM', 'BILLING_SETUP', 'SERVICE_SETUP', 'ACTIVATE'].indexOf(a.taskType) -
          ['VALIDATE', 'RESERVE_MSISDN', 'RESERVE_SIM', 'BILLING_SETUP', 'SERVICE_SETUP', 'ACTIVATE'].indexOf(b.taskType) ||
          (a.lineKey ?? '').localeCompare(b.lineKey ?? '')).map((task) => <li key={task.id}>
          <strong>{task.taskType.replaceAll('_', ' ')}</strong>{task.lineKey ? ` · ${task.lineKey}` : ''} — {task.state}
          {task.state === 'PENDING' && task.prerequisites.length > 0 &&
            <small> · depends on {task.prerequisites.length} task(s)</small>}
          {detail.attempts.filter((attempt) => attempt.taskId === task.id).map((attempt) =>
            <small key={attempt.attemptNo}> · attempt {attempt.attemptNo}: {attempt.outcome}
              {attempt.reasonCode ? ` (${attempt.reasonCode})` : ''}</small>)}</li>)}</ol>
        {detail.fallout.length > 0 && <><h3>Recorded fallout</h3><ul>{detail.fallout.map((event) =>
          <li key={event.evidenceRef}>{event.reasonCode} · {event.evidenceRef}</li>)}</ul></>}
        <h3>Status history</h3><ol>{detail.history.map((event) => <li key={event.sequence}>
          {event.newStatus} · {event.reasonCode} · {new Date(event.occurredAt).toLocaleString()}
        </li>)}</ol>
        {detail.status !== 'COMPLETED' && <p>No product or service is active from this order.</p>}
        {['ACKNOWLEDGED', 'IN_PROGRESS'].includes(detail.status) && <p role="status">Activation pending. Status refreshes every three seconds while this view is open. Core CRM's fulfilment worker must be enabled; refreshing does not activate an order.</p>}
        {['HELD', 'FAILED'].includes(detail.status) && <p role="status">{detail.status === 'HELD' ? 'Order held' : 'Order failed'}. Review recorded fallout and diagnosis below. No activation or business retry is offered.</p>}
        {detail.status === 'COMPLETED' && <div role="status"><p>Simulated fulfilment completed. Read the account inventory to see verified subscription references.</p>
          {onSubscriptions && <button className="p3-primary" onClick={onSubscriptions}>View account subscriptions</button>}</div>}
        <OrderDiagnosisPanel detail={detail} workspace={workspace} active={active}
          onExpired={onExpired} onOrderRefresh={(latest) => {
            if (currentScope.current === scope && orderId === latest.id) publish(latest);
          }} /></>}
    </div>}
  </section>;
}
