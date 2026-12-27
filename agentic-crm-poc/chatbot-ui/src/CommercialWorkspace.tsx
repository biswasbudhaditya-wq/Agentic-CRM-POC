import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AgentRequestError } from './agentApi';
import { createQuote, getQuote, samePrice, matchProducts, previewQuote, type Candidate, type MatchResult,
  type Needs, type Price, type Quote } from './commercialApi';
import type { WorkspaceContext } from './workspaceApi';
import { wholeGb } from './wholeGb';

type Props = { workspace: WorkspaceContext | null; active: boolean; quoteId: string | null;
  onQuote: (quote: Quote) => void; onSelectCustomer: () => void; onExpired: (error: AgentRequestError) => void;
  staticMode?: boolean; onBusy?: (busy: boolean) => void };
type Basis = '' | 'RECURRING' | 'FIRST_PERIOD';
type LineForm = { data: string; ott: 'ANY' | 'NONE' | 'BASIC' | 'PREMIUM' };
const blankLine = (): LineForm => ({ data: '', ott: 'ANY' });
const amount = /^\d+\.\d{2}$/;

const previewPrice: Price = { currency: 'INR', recurringPeriod: 'MONTH', recurringTotal: '588.82',
  oneTimeTotal: '59.00', firstPeriodTotal: '647.82', catalogRevision: 'CAT-DEMO-1',
  configurationDigest: 'preview-only', components: [
    { lineKey: 'L1', componentKey: 'BASE', chargeCode: 'RENTAL', kind: 'RECURRING',
      netAmount: '499.00', taxAmount: '89.82', grossAmount: '588.82', period: 'MONTH' },
    { lineKey: 'L1', componentKey: 'PARENT', chargeCode: 'ACTIVATION', kind: 'ONE_TIME',
      netAmount: '50.00', taxAmount: '9.00', grossAmount: '59.00', period: null },
  ] };
const previewCandidate: Candidate = { candidateRef: 'PREVIEW-POST-499', rank: 1,
  configuration: { lines: [{ lineKey: 'L1', parentOfferingId: '00000000-0000-4000-8000-000000000001',
    baseOfferingId: '00000000-0000-4000-8000-000000000002', addons: [] }], familyGroupRef: null,
    sharedDataAccepted: null, guaranteedLineQuotaRequired: null },
  price: previewPrice, verifiedBenefits: ['L1:75 GB data', 'L1:BASIC OTT'], unmetPreferences: [], label: 'POST-499' };

export function CommercialWorkspace({ workspace, active, quoteId, onQuote, onSelectCustomer,
  onExpired, staticMode = false, onBusy }: Props) {
  const [budget, setBudget] = useState(staticMode ? '600.00' : '');
  const [basis, setBasis] = useState<Basis>(staticMode ? 'RECURRING' : '');
  const [lines, setLines] = useState<LineForm[]>(staticMode ? [{ data: '60', ott: 'BASIC' }] : [blankLine()]);
  const [shared, setShared] = useState(false);
  const [quota, setQuota] = useState(false);
  const [roaming, setRoaming] = useState(false);
  const [roamingDays, setRoamingDays] = useState('');
  const [roamingData, setRoamingData] = useState('');
  const [version, setVersion] = useState(1);
  const [result, setResult] = useState<MatchResult | null>(staticMode ? {
    status: 'MATCHED', catalogRevision: 'CAT-DEMO-1', needsVersion: 1,
    candidates: [previewCandidate], unmetCriteria: [], question: null } : null);
  const [selected, setSelected] = useState<Candidate | null>(staticMode ? previewCandidate : null);
  const [reviewPrice, setReviewPrice] = useState<Price | null>(staticMode ? previewPrice : null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState('');
  const [quoteLocked, setQuoteLocked] = useState(false);
  const quoteSubmitting = useRef(false);
  useEffect(() => { onBusy?.(!!busy); return () => onBusy?.(false); }, [busy, onBusy]);
  const [error, setError] = useState<AgentRequestError | null>(null);
  const sequence = useRef(0);
  const scope = `${workspace?.customer?.id ?? ''}:${workspace?.account?.id ?? ''}`;

  useEffect(() => {
    if (staticMode) return;
    sequence.current++;
    setResult(null); setSelected(null); setReviewPrice(null); setQuote(null); setError(null);
  }, [scope, staticMode]);

  useEffect(() => {
    if (staticMode || !quoteId || !active) return;
    const current = ++sequence.current;
    setBusy('Loading quote'); setError(null); setQuote(null);
    void getQuote(quoteId).then((value) => { if (current === sequence.current) setQuote(value); })
      .catch((cause) => { if (current === sequence.current) fail(cause); })
      .finally(() => { if (current === sequence.current) setBusy(''); });
    return () => { sequence.current++; };
  }, [quoteId, active, scope, staticMode]);

  function fail(cause: unknown) {
    const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Commercial operation failed.', 0);
    setError(problem);
    if (problem.status === 401) onExpired(problem);
  }

  function change(action: () => void) {
    action(); setVersion((current) => current + 1);
    sequence.current++; setResult(null); setSelected(null); setReviewPrice(null); setError(null);
  }

  function setLine(index: number, field: keyof LineForm, value: string) {
    change(() => setLines((current) => current.map((line, at) => at === index ?
      { ...line, [field]: value } as LineForm : line)));
  }

  async function runMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (staticMode || !workspace?.customer || !workspace.account || !active || busy) return;
    if (!amount.test(budget) || !basis || lines.some((line) => wholeGb(line.data) === null) ||
        roaming && (!/^\d{1,3}$/.test(roamingDays) || !/^\d{1,3}$/.test(roamingData))) {
      setError(new AgentRequestError('Enter a gross budget with two decimal places, choose its period, and enter whole GB for each line (for example, 30 or 30.00).', 400)); return;
    }
    const needs: Needs = { version, connectionType: workspace.account.type,
      budget: { amount: budget, basis, hard: true }, allowSharedData: shared,
      guaranteedLineQuotaRequired: quota, lines: lines.map((line, index) => ({
        lineKey: `L${index + 1}`, dataGb: { value: wholeGb(line.data)!, hard: true },
        ...(line.ott !== 'ANY' ? { ott: { value: line.ott, hard: true } } : {}),
        ...(roaming ? { roaming: { required: true, zone: 'DEMO_A' as const,
          days: Number(roamingDays), dataGb: Number(roamingData), hard: true } } : {}),
        voice: { value: 'DOMESTIC_UNLIMITED', hard: true },
      })) };
    const current = ++sequence.current;
    setBusy('Matching plans'); setError(null); setResult(null); setSelected(null); setReviewPrice(null);
    try {
      const matched = await matchProducts(workspace.contextVersion, needs);
      if (current === sequence.current) setResult(matched);
    } catch (cause) { if (current === sequence.current) fail(cause); }
    finally { if (current === sequence.current) setBusy(''); }
  }

  async function review(candidate: Candidate) {
    if (staticMode || !workspace || busy) return;
    const current = ++sequence.current;
    setBusy('Rechecking price'); setError(null); setSelected(null); setReviewPrice(null);
    try {
      const checked = await previewQuote(workspace.contextVersion, candidate);
      if (!samePrice(checked, candidate.price)) {
        throw new AgentRequestError('Price changed. Run matching again.', 409, 'CATALOG_CHANGED');
      }
      if (current === sequence.current) { setSelected(candidate); setReviewPrice(checked); }
    } catch (cause) { if (current === sequence.current) fail(cause); }
    finally { if (current === sequence.current) setBusy(''); }
  }

  async function saveQuote() {
    if (!selected || !reviewPrice || !result || !workspace || busy || staticMode || quoteLocked || quoteSubmitting.current) return;
    quoteSubmitting.current = true;
    const current = ++sequence.current;
    setBusy('Saving draft quote'); setError(null);
    try {
      const saved = await createQuote(workspace.contextVersion, selected, result.needsVersion);
      if (current === sequence.current) { setQuoteLocked(true); setQuote(saved); onQuote(saved); }
    } catch (cause) { if (current === sequence.current) { fail(cause); if (cause instanceof AgentRequestError && cause.code === 'QUOTE_OUTCOME_UNKNOWN') setQuoteLocked(true); } }
    finally { quoteSubmitting.current = false; if (current === sequence.current) setBusy(''); }
  }

  if (quoteId) return <section className="p3-commercial" aria-labelledby="p3-commercial-title">
    <header><p className="p3-eyebrow">DRAFT QUOTATION</p><h2 id="p3-commercial-title">{quote?.quoteRef ?? 'Quote details'}</h2>
      <p>Review the saved quotation below before explicitly submitting an order. No service or product is activated here.</p></header>
    {busy && <p role="status">{busy}…</p>}{error && <p className="p3-catalog-alert" role="alert">{error.message}</p>}
    {quote && <div className="p3-card"><p><strong>Status:</strong> {quote.status} · <strong>Expires:</strong> {quote.expiresAt}</p>
      <p>Catalog {quote.catalogRevision} · version {quote.version}</p><PriceView price={quote.price} /></div>}
  </section>;

  return <section className="p3-commercial" aria-labelledby="p3-commercial-title">
    <header><p className="p3-eyebrow">DETERMINISTIC CONFIGURATION</p><h2 id="p3-commercial-title">Match plans and prepare a quote</h2>
      <p>Use confirmed needs. Prices are gross synthetic INR; matching never calls the AI model or buys a service.</p></header>
    {staticMode && <p className="p3-catalog-preview" role="status">Layout preview · example POST-499 result</p>}
    {!staticMode && (!workspace?.customer || !workspace.account) && <div className="p3-card p3-commercial-empty">
      <h3>Select a customer and account first</h3><p>Matching is scoped to one active billing account.</p>
      <button className="p3-secondary" type="button" onClick={onSelectCustomer}>Find customer</button></div>}
    {(staticMode || workspace?.customer && workspace.account) && <>
      <form className="p3-card p3-commercial-form" onSubmit={runMatch}><h3>Confirmed customer needs</h3>
        <p>{staticMode ? 'Example account: POSTPAID' : `${workspace?.customer?.customerRef} · ${workspace?.account?.accountRef} · ${workspace?.account?.type}`}</p>
        <div className="p3-commercial-fields"><label>Gross budget (INR)<input value={budget} inputMode="decimal" placeholder="600.00"
          onChange={(event) => change(() => setBudget(event.target.value))} required /></label>
          <label>Budget covers<select value={basis} onChange={(event) => change(() => setBasis(event.target.value as Basis))} required>
            <option value="">Choose period</option><option value="RECURRING">Recurring {workspace?.account?.type === 'PREPAID' ? 'per 30 days' : 'per month'}</option>
            <option value="FIRST_PERIOD">First period including fees</option></select></label>
          <label>Number of lines<select value={lines.length} onChange={(event) => change(() => setLines(Array.from(
            { length: Number(event.target.value) }, (_, index) => lines[index] ?? blankLine())))}>
            {[1, 2, 3, 4].map((count) => <option key={count} value={count}>{count}</option>)}</select></label></div>
        <div className="p3-commercial-lines">{lines.map((line, index) => <fieldset key={index}><legend>Line {index + 1}</legend>
          <label>Required data GB (whole GB)<input value={line.data} inputMode="decimal" placeholder="60"
            onChange={(event) => setLine(index, 'data', event.target.value)} required /></label>
          <label>OTT requirement<select value={line.ott} onChange={(event) => setLine(index, 'ott', event.target.value)}>
            <option value="ANY">No preference</option><option value="NONE">No OTT</option>
            <option value="BASIC">At least Basic</option><option value="PREMIUM">Premium</option></select></label>
        </fieldset>)}</div>
        {lines.length >= 3 && <div className="p3-commercial-checks"><label><input type="checkbox" checked={shared}
          onChange={(event) => change(() => setShared(event.target.checked))} /> Accept a shared family data pool</label>
          <label><input type="checkbox" checked={quota} onChange={(event) => change(() => setQuota(event.target.checked))} />
            Require a guaranteed quota for each line</label></div>}
        <div className="p3-commercial-checks"><label><input type="checkbox" checked={roaming}
          onChange={(event) => change(() => setRoaming(event.target.checked))} /> Require one trip in demo roaming zone A</label></div>
        {roaming && <div className="p3-commercial-fields"><label>Roaming days<input value={roamingDays} inputMode="numeric"
          onChange={(event) => change(() => setRoamingDays(event.target.value))} required /></label>
          <label>Roaming data GB<input value={roamingData} inputMode="numeric"
            onChange={(event) => change(() => setRoamingData(event.target.value))} required /></label></div>}
        <button className="p3-primary" type="submit" disabled={staticMode || !active || !!busy}>Find eligible configurations</button>
      </form>
      {busy && <p role="status" className="p3-commercial-status">{busy}…</p>}
      {error && <div className="p3-catalog-alert" role="alert"><strong>{error.message}</strong>
        {error.correlationId && <small>Reference: {error.correlationId}</small>}</div>}
      {result && <div className="p3-commercial-results"><h3>Matching result · {result.status.replace('_', ' ')}</h3>
        {result.status === 'NEEDS_CLARIFICATION' && <p>{result.question}</p>}
        {result.status === 'LIMIT_REACHED' && <p>Search stopped at its safety bound. No optimal recommendation is claimed.</p>}
        {result.status === 'NO_MATCH' && <p>No eligible configuration meets the confirmed requirements and budget. Change a requirement deliberately to try again.</p>}
        {result.candidates.map((candidate) => <article className="p3-card p3-commercial-candidate" key={candidate.candidateRef}>
          <div><span className="p3-catalog-ref">OPTION {candidate.rank}</span><h4>{candidate.label}</h4></div>
          <p>{candidate.verifiedBenefits.join(' · ')}</p>
          <p><strong>₹{candidate.price.recurringTotal}</strong> {candidate.price.recurringPeriod === 'MONTH' ? 'per month' : 'per 30 days'}
            {' · '}₹{candidate.price.firstPeriodTotal} first period including fees</p>
          {candidate.unmetPreferences.length > 0 && <p>Unmet preferences: {candidate.unmetPreferences.join(', ')}</p>}
          <button type="button" className="p3-secondary" disabled={staticMode || !!busy} onClick={() => void review(candidate)}>Review price breakdown</button>
        </article>)}
      </div>}
      {selected && reviewPrice && <div className="p3-card p3-commercial-review"><h3>Review draft quotation</h3>
        <p>Catalog {reviewPrice.catalogRevision}. Saving creates a draft quote for the selected customer and account only.</p>
        <PriceView price={reviewPrice} />
        <button className="p3-primary" type="button" disabled={staticMode || !!busy || quoteLocked} onClick={() => void saveQuote()}>Save reviewed draft quote</button>
      </div>}
      {quote && <p className="p3-catalog-alert" role="status">Draft quote {quote.quoteRef} saved. It expires at {quote.expiresAt}. No order was submitted.</p>}
    </>}
  </section>;
}

export function PriceView({ price }: { price: Price }) {
  return <div className="p3-commercial-price"><div className="p3-commercial-totals"><span>Recurring {price.recurringPeriod === 'MONTH' ? 'per month' : 'per 30 days'} <strong>₹{price.recurringTotal}</strong></span>
    <span>One-time <strong>₹{price.oneTimeTotal}</strong></span><span>First period <strong>₹{price.firstPeriodTotal}</strong></span></div>
    <p className="p3-commercial-scroll-hint">Scroll the price table sideways to see every amount.</p>
    <div className="p3-commercial-table-wrap" tabIndex={0} role="region" aria-label="Price components, scroll horizontally"><table><caption>Exact synthetic price components in INR</caption>
      <thead><tr><th scope="col">Line / component</th><th scope="col">Charge</th><th scope="col">Net</th><th scope="col">Tax</th><th scope="col">Gross</th></tr></thead>
      <tbody>{price.components.map((item) => <tr key={item.lineKey + item.componentKey + item.chargeCode}>
        <th scope="row">{item.lineKey} · {item.componentKey}</th><td>{item.chargeCode} · {item.kind}</td>
        <td>₹{item.netAmount}</td><td>₹{item.taxAmount}</td><td>₹{item.grossAmount}</td></tr>)}</tbody></table></div>
    <p className="p3-commercial-note">Synthetic 18% tax is rounded per extended charge. First period includes one-time fees. This is a quote, not an invoice.</p>
  </div>;
}

export function CommercialPreview() {
  return <div className="p3-preview p3-live"><a className="p3-skip" href="#p3-main">Skip to content</a>
    <header className="p3-header"><div className="p3-brand"><span className="p3-brand-mark">P</span><span><strong>POC</strong><small>Telecom CRM</small></span></div>
      <span className="p3-preview-pill">QUOTE PREVIEW</span></header>
    <main id="p3-main" className="p3-main p3-catalog-preview-main"><CommercialWorkspace workspace={null}
      active quoteId={null} onQuote={() => {}} onSelectCustomer={() => {}} onExpired={() => {}} staticMode /></main>
  </div>;
}
