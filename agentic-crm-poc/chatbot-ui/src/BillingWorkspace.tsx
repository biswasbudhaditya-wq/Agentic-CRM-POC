import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AgentRequestError, MAX_MESSAGE_LENGTH, selectBillingChoice, startBillingInvestigation } from './agentApi';
import type { BillingChoices, BillingResult } from './billingRecords';
import type { CustomerSummary } from './crmRecords';
import { submitOnEnter } from './keyboard';

type BillingSession = 'opening' | 'active' | 'unavailable' | 'expired';

const sessionLabels: Record<BillingSession, string> = {
  opening: 'Opening session', active: 'Session active', unavailable: 'Session unavailable', expired: 'Session expired',
};
const resultLabels: Record<BillingResult['status'], string> = {
  NEEDS_CUSTOMER: 'Customer selection', NEEDS_ACCOUNT: 'Account selection', NO_INCREASE: 'No bill increase',
  LATEST_BILL: 'Latest finalized bill',
  EXPLAINED: 'Increase explained', PARTIAL: 'Partially explained', INCONCLUSIVE: 'Investigation inconclusive',
};
const reasons: Record<string, string> = {
  NO_CUSTOMER_MATCH: 'No customers matched. Try a different name, mobile number, or customer reference.',
  SEARCH_CRITERIA_REQUIRED: 'Include a customer name, mobile number, or customer reference.',
  NO_ELIGIBLE_ACCOUNT: 'This customer has no active billing account to investigate.',
  MISSING_INVOICE: 'Two finalized monthly bills are required for this account.',
  NO_FINALIZED_INVOICE: 'No finalized bill is available for this account.',
  NONCONSECUTIVE_PERIODS: 'The finalized bills cover months with a gap between them.',
  UNSUPPORTED_CURRENCY: 'The available bills could not be compared in INR.',
  INCONSISTENT_TOTALS: 'The billed totals could not be verified against the charge lines.',
  EVIDENCE_LIMIT: 'The billing records exceed the investigation limit.',
  EVIDENCE_MISSING: 'Some changes still lack supporting evidence.',
  EVIDENCE_INVALID: 'Some billing evidence could not be verified.',
  FOLLOW_UP_UNAVAILABLE: 'A service became unavailable during the investigation. Verified findings are shown below.',
  DEPENDENCY_UNAVAILABLE: 'A required service is unavailable. Start a new investigation when it is reachable.',
  DEPENDENCY_INVALID_RESPONSE: 'The billing service returned details that could not be verified.',
  COMPARISON_CHANGED: 'The available bills changed during the investigation. Start over to compare the latest bills.',
  BUDGET_EXHAUSTED: 'The investigation reached its time or lookup limit.',
  MODEL_INVALID_ACTION: 'The agent could not make a valid billing lookup.',
  MODEL_STOPPED: 'The investigation ended with changes still unverified.',
  NO_DISCREPANCY: 'The bill total stayed the same.',
  BILL_DECREASED: 'The latest bill is lower than the previous bill.',
};
const causes: Record<BillingResult['findings'][number]['causeCode'], string> = {
  ROAMING_USAGE_CHANGE: 'Roaming usage change', DISCOUNT_EXPIRED: 'Discount expired',
  RECURRING_ORDER_CHANGE: 'Recurring charge changed by an order', UNVERIFIED: 'Cause unverified',
};

const wholeAmount = new Intl.NumberFormat('en-IN');
const billDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function amount(value: string, signed = false) {
  const [integer, cents] = value.replace(/^-/, '').split('.');
  const nonzero = BigInt(integer) !== 0n || cents !== '00';
  const sign = nonzero ? (value.startsWith('-') ? '−' : signed ? '+' : '') : '';
  return `${sign}₹${wholeAmount.format(BigInt(integer))}.${cents}`;
}

function period(start: string, endExclusive: string) {
  const end = new Date(endExclusive);
  end.setUTCDate(end.getUTCDate() - 1);
  return `${billDate.format(new Date(start))} – ${billDate.format(end)}`;
}

function evidenceId(ref: string) {
  return `billing-evidence-${ref}`;
}

function BillingComparison({ result }: { result: BillingResult }) {
  const comparison = result.comparison;
  if (!comparison) return null;
  const findings = new Map(result.findings.map((finding) => [finding.changeRef, finding]));
  const sources = new Map(result.evidence.map((evidence) => [evidence.ref, evidence]));
  return (
    <>
      <div className="bill-periods">
        {([['Previous bill', comparison.previous], ['Latest bill', comparison.current]] as const).map(([label, invoice]) => (
          <div className="bill-period" key={label}>
            <h3>{label}</h3>
            <strong>{amount(invoice.totalAmount)}</strong>
            <p>{period(invoice.periodStart, invoice.periodEndExclusive)}</p>
            <p className="billing-reference">{invoice.invoiceRef}</p>
          </div>
        ))}
      </div>
      <dl className="billing-metrics">
        <div><dt>Bill change</dt><dd>{amount(comparison.delta, true)}</dd></div>
        {comparison.explainedDelta !== null && <div><dt>Explained</dt><dd>{amount(comparison.explainedDelta)}</dd></div>}
        {comparison.unexplainedDelta !== null && <div><dt>Unexplained</dt><dd>{amount(comparison.unexplainedDelta)}</dd></div>}
      </dl>
      {comparison.changes.length > 0 && (
        <section className="billing-detail" aria-labelledby="charges-heading">
          <h3 id="charges-heading">Charge changes</h3>
          <ul className="billing-list">
            {comparison.changes.map((change) => {
              const finding = findings.get(change.changeRef);
              return (
                <li key={change.changeRef}>
                  <div className="record-heading"><strong>{change.label}</strong><strong>{amount(change.changeAmount, true)}</strong></div>
                  <p>Previous {amount(change.previousAmount)} · Latest {amount(change.currentAmount)}</p>
                  {finding && <p>{finding.state === 'CONFIRMED' ? `Confirmed · ${causes[finding.causeCode]}` : causes.UNVERIFIED}</p>}
                  {!!finding?.evidenceRefs.length && (
                    <ul className="billing-source-links">
                      {finding.evidenceRefs.map((ref) => (
                        <li key={ref}><a href={'#' + evidenceId(ref)} onClick={(event) => {
                          event.preventDefault();
                          document.getElementById(evidenceId(ref))?.focus();
                        }}>{sources.get(ref)?.displayRef}</a></li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {result.evidence.length > 0 && (
        <section className="billing-detail" aria-labelledby="evidence-heading">
          <h3 id="evidence-heading">Supporting evidence</h3>
          <ul className="billing-list">
            {result.evidence.map((source) => (
              <li key={source.ref} id={evidenceId(source.ref)} tabIndex={-1} className="billing-source">
                <strong>{source.displayRef}</strong><p>{source.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function ChoiceList({ choices, disabled, select }: {
  choices: BillingChoices; disabled: boolean; select: (kind: BillingChoices['kind'], id: string) => void;
}) {
  return (
    <>
      {choices.hasMore && <p>More customers matched. Refine the search or choose a listed customer.</p>}
      <ul className="candidate-list">
        {choices.items.map((item) => {
          const name = 'fullName' in item ? item.fullName : item.accountRef;
          const reference = 'customerRef' in item ? `${item.customerRef} · ${item.mobileMasked}` : 'Active account';
          return (
            <li key={item.id}>
              <div><strong>{name}</strong><span>{reference}</span></div>
              <button type="button" className="secondary" disabled={disabled}
                aria-label={`Choose ${name}${'customerRef' in item ? `, ${item.customerRef}` : ''}`}
                onClick={() => select(choices.kind, item.id)}>Choose</button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function BillingWorkspace({ session, customer, onSessionExpired, restartSession }: {
  session: BillingSession; customer: CustomerSummary | null;
  onSessionExpired: (error: AgentRequestError) => void; restartSession: () => void;
}) {
  const [message, setMessage] = useState('');
  const [useSelected, setUseSelected] = useState(false);
  const [result, setResult] = useState<BillingResult | null>(null);
  const [failure, setFailure] = useState<AgentRequestError | null>(null);
  const [activity, setActivity] = useState('');
  const active = useRef<AbortController | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => {
    const request = active.current;
    active.current = null;
    request?.abort();
  }, []);
  useEffect(() => {
    if (result || failure) feedback.current?.focus();
  }, [result, failure]);

  function reset() {
    active.current?.abort();
    active.current = null;
    setActivity('');
    setResult(null);
    setFailure(null);
    requestAnimationFrame(() => composer.current?.focus());
  }

  async function perform(label: string, action: (signal: AbortSignal) => Promise<BillingResult>) {
    if (active.current || session !== 'active') return;
    const request = new AbortController();
    active.current = request;
    setActivity(label);
    setFailure(null);
    try {
      const response = await action(request.signal);
      if (active.current === request && !request.signal.aborted) setResult(response);
    } catch (error) {
      if (active.current !== request || request.signal.aborted) return;
      const problem = error instanceof AgentRequestError ? error : new AgentRequestError('The billing request failed.', 0);
      setResult(null);
      setFailure(problem);
      if (problem.status === 401 && problem.code === 'SESSION_REQUIRED') onSessionExpired(problem);
    } finally {
      if (active.current === request) {
        active.current = null;
        setActivity('');
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || !message.trim() || session !== 'active') return;
    setResult(null);
    void perform('Starting investigation', (signal) => startBillingInvestigation(message.trim(), !!customer && useSelected, signal));
  }

  function select(kind: BillingChoices['kind'], id: string) {
    if (!result || result.choices?.kind !== kind || !result.choices.items.some((item) => item.id === id)) return;
    void perform(kind === 'CUSTOMER' ? 'Loading billing account' : 'Investigating bills',
      (signal) => selectBillingChoice(result, kind, id, signal));
  }

  return (
    <div className="billing-workspace">
      <section className="chat-panel billing-intake" aria-labelledby="billing-heading">
        <div className="chat-header">
          <h2 id="billing-heading">Billing investigation</h2>
          <p className="connection-status" role="status" data-state={session}>
            <span className="status-indicator" aria-hidden="true" />{sessionLabels[session]}
          </p>
        </div>
        <form className="chat-form billing-form" onSubmit={submit}>
          <label htmlFor="billing-message">Billing question</label>
          <div className="composer">
            <textarea id="billing-message" ref={composer} rows={3} maxLength={MAX_MESSAGE_LENGTH} value={message}
              placeholder="Why did the bill increase for CRM-000034?" disabled={session !== 'active' || !!activity}
              onChange={(event) => setMessage(event.target.value)} onKeyDown={submitOnEnter} />
            <button type="submit" disabled={session !== 'active' || !!activity || !message.trim()}>Investigate</button>
          </div>
          {customer && (
            <label className="billing-customer-option">
              <input type="checkbox" checked={useSelected} disabled={session !== 'active' || !!activity}
                onChange={(event) => setUseSelected(event.target.checked)} />
              Use selected customer · {customer.fullName} ({customer.customerRef})
            </label>
          )}
        </form>
        {activity && <p className="workspace-notice" role="status">{activity}…</p>}
        {activity && (
          <div className="billing-reset"><button type="button" className="secondary" onClick={reset}>Start over</button></div>
        )}
      </section>
      {(failure || session === 'unavailable' || session === 'expired') && (
        <section className="record-card billing-alert" role="alert" aria-labelledby="billing-error-heading">
          <h2 id="billing-error-heading" tabIndex={-1} ref={feedback}>{session === 'expired' ? 'Billing session expired' : 'Billing request interrupted'}</h2>
          <p>{session === 'expired' ? 'Start a new CSR session, then start the investigation again.' :
            session === 'unavailable' ? 'The CRM agent could not open a session.' :
              failure?.code === 'INVESTIGATION_IN_PROGRESS' ? 'The previous investigation is still running. Try again when it finishes.' :
                failure?.message}</p>
          {failure?.correlationId && <p className="trace-id">Reference: {failure.correlationId}</p>}
          {session === 'active' && <button type="button" className="secondary" onClick={reset}>Start over</button>}
          {(session === 'unavailable' || session === 'expired') && (
            <button type="button" onClick={() => { reset(); setUseSelected(false); restartSession(); }}>
              {session === 'expired' ? 'Start new session' : 'Retry session'}
            </button>
          )}
        </section>
      )}
      {result && (
        <section className="record-card billing-result" aria-labelledby="billing-result-heading">
          <h2 id="billing-result-heading" tabIndex={-1} ref={feedback}>{resultLabels[result.status]}</h2>
          {(result.customer || result.account) && (
            <dl className="record-fields billing-scope">
              {result.customer && <><dt>Customer</dt><dd>{result.customer.fullName} · {result.customer.customerRef}</dd></>}
              {result.account && <><dt>Billing account</dt><dd><strong>{result.account.accountRef}</strong></dd></>}
            </dl>
          )}
          {Object.hasOwn(reasons, result.reason) && <p className="record-status">{reasons[result.reason]}</p>}
          {result.choices && <ChoiceList choices={result.choices} disabled={!!activity || session !== 'active'} select={select} />}
          {result.latestInvoice && (
            <div className="bill-period">
              <strong>{amount(result.latestInvoice.totalAmount)}</strong>
              <p>{period(result.latestInvoice.periodStart, result.latestInvoice.periodEndExclusive)}</p>
              <p className="billing-reference">{result.latestInvoice.invoiceRef}</p>
            </div>
          )}
          <BillingComparison result={result} />
          <p className="trace-id">Reference: {result.correlationId}</p>
          {!activity && <button type="button" className="secondary" onClick={reset}>Start over</button>}
        </section>
      )}
    </div>
  );
}
