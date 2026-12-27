import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AgentRequestError } from './agentApi';
import { answerAdvisor, readAdvisor, recommendAdvisor, startAdvisor, type AdvisorResult } from './advisorApi';
import { createQuote, previewQuote, samePrice, type Candidate, type Needs, type Price, type Quote } from './commercialApi';
import { PriceView } from './CommercialWorkspace';
import type { WorkspaceContext } from './workspaceApi';
import { wholeGb } from './wholeGb';

type Props = { workspace: WorkspaceContext | null; active: boolean; onQuote: (quote: Quote) => void;
  onSelectCustomer: () => void; onExpired: (error: AgentRequestError) => void;
  onManual: () => void; onBusy?: (busy: boolean) => void };
type Line = { data: string; ott: 'ANY' | 'NONE' | 'BASIC' | 'PREMIUM' };
const blank = (): Line => ({ data: '', ott: 'ANY' });
const money = /^(?:0|[1-9]\d{0,8})\.\d{2}$/;

export function AdvisorWizard({ workspace, active, onQuote, onSelectCustomer, onExpired, onManual, onBusy }: Props) {
  const [message, setMessage] = useState('');
  const [budget, setBudget] = useState('');
  const [basis, setBasis] = useState<'' | 'RECURRING' | 'FIRST_PERIOD'>('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [shared, setShared] = useState(false);
  const [quota, setQuota] = useState(false);
  const [roaming, setRoaming] = useState(false);
  const [days, setDays] = useState('');
  const [tripData, setTripData] = useState('');
  const [run, setRun] = useState<AdvisorResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [price, setPrice] = useState<Price | null>(null);
  const [busy, setBusy] = useState('');
  const [quoteLocked, setQuoteLocked] = useState(false);
  const quoteSubmitting = useRef(false);
  useEffect(() => { onBusy?.(!!busy); return () => onBusy?.(false); }, [busy, onBusy]);
  const [error, setError] = useState<AgentRequestError | null>(null);
  const sequence = useRef(0);
  const scope = `${workspace?.customer?.id ?? ''}:${workspace?.account?.id ?? ''}:${workspace?.contextVersion ?? -1}`;

  useEffect(() => {
    const current = ++sequence.current;
    setRun(null); setSelected(null); setPrice(null); setDirty(false); setError(null);
    setBudget(''); setBasis(''); setLines([blank()]); setShared(false); setQuota(false);
    setRoaming(false); setDays(''); setTripData(''); setMessage('');
    if (active && workspace?.advisory) {
      void readAdvisor(workspace.advisory.runId).then((value) => {
        if (current === sequence.current) { setRun(value); fill(value.needs); }
      }).catch((cause) => { if (current === sequence.current && cause instanceof AgentRequestError && cause.status === 401) onExpired(cause); });
    }
    return () => { sequence.current++; };
  // Workspace version changes invalidate any pending review; the server supplies the current run summary.
  }, [scope, active]);

  function fail(cause: unknown) {
    const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('The Advisor request failed.', 0);
    setError(problem);
    if (problem.status === 401) onExpired(problem);
  }
  function edit(action: () => void) {
    if (busy) return;
    action(); setDirty(true); setSelected(null); setPrice(null); setError(null); sequence.current++;
  }
  function fill(value: Record<string, unknown>) {
    setBudget(''); setBasis(''); setLines([blank()]); setShared(false); setQuota(false);
    setRoaming(false); setDays(''); setTripData('');
    const b = value.budget;
    if (b && typeof b === 'object') {
      const item = b as Record<string, unknown>;
      if (typeof item.amount === 'string') setBudget(item.amount);
      if (item.basis === 'RECURRING' || item.basis === 'FIRST_PERIOD') setBasis(item.basis);
    }
    const offered = value.lines;
    if (Array.isArray(offered) && offered.length >= 1 && offered.length <= 4) {
      setLines(offered.map((entry) => {
        const line = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
        const data = line.dataGb && typeof line.dataGb === 'object' ? line.dataGb as Record<string, unknown> : {};
        const ott = line.ott && typeof line.ott === 'object' ? line.ott as Record<string, unknown> : {};
        return { data: typeof data.value === 'number' ? String(data.value) : '',
          ott: ott.value === 'NONE' || ott.value === 'BASIC' || ott.value === 'PREMIUM' ? ott.value : 'ANY' };
      }));
    }
    if (typeof value.allowSharedData === 'boolean') setShared(value.allowSharedData);
    if (typeof value.guaranteedLineQuotaRequired === 'boolean') setQuota(value.guaranteedLineQuotaRequired);
    if (Array.isArray(offered) && offered.some((line) => line && typeof line === 'object' &&
        (line as Record<string, unknown>).roaming && typeof (line as Record<string, unknown>).roaming === 'object' &&
        ((line as Record<string, unknown>).roaming as Record<string, unknown>).required === true)) setRoaming(true);
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !workspace?.account || busy || !message.trim()) return;
    const current = ++sequence.current; setBusy('Asking Product Advisor'); setError(null); setSelected(null); setPrice(null);
    try {
      const value = run ? await answerAdvisor(run.runId, run.version, workspace.contextVersion, { message: message.trim() })
        : await startAdvisor(workspace.contextVersion, { message: message.trim() });
      if (current === sequence.current) { setRun(value); fill(value.needs); setDirty(value.status === 'NEEDS_CLARIFICATION'); setMessage(''); }
    } catch (cause) { if (current === sequence.current) fail(cause); }
    finally { if (current === sequence.current) setBusy(''); }
  }

  function confirmedNeeds(): Omit<Needs, 'version'> | null {
    if (!workspace?.account || !money.test(budget) || !basis || lines.some((line) => wholeGb(line.data) === null) ||
        shared && quota || roaming && (!/^\d{1,3}$/.test(days) || !/^\d{1,4}$/.test(tripData) || Number(days) > 365 || Number(tripData) > 1000)) return null;
    return { connectionType: workspace.account.type, budget: { amount: budget, basis, hard: true },
      allowSharedData: lines.length >= 3 && shared, guaranteedLineQuotaRequired: lines.length >= 3 && quota,
      lines: lines.map((line, index) => ({ lineKey: `L${index + 1}`,
        dataGb: { value: wholeGb(line.data)!, hard: true },
        ...(line.ott === 'ANY' ? {} : { ott: { value: line.ott, hard: true } }),
        ...(roaming ? { roaming: { required: true, zone: 'DEMO_A' as const,
          days: Number(days), dataGb: Number(tripData), hard: true } } : {}),
      })) };
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !workspace?.account || busy) return;
    const needs = confirmedNeeds();
    if (!needs) { setError(new AgentRequestError('Enter a gross budget with two decimal places, choose its period, and enter whole GB for each line (for example, 30 or 30.00). Shared and guaranteed quotas cannot both be selected.', 400)); return; }
    const current = ++sequence.current; setBusy('Confirming needs'); setError(null); setSelected(null); setPrice(null);
    try {
      const value = run ? await answerAdvisor(run.runId, run.version, workspace.contextVersion, { needsPatch: needs })
        : await startAdvisor(workspace.contextVersion, { needs });
      if (current === sequence.current) { setRun(value); setDirty(false); }
    } catch (cause) { if (current === sequence.current) fail(cause); }
    finally { if (current === sequence.current) setBusy(''); }
  }

  async function recommend() {
    if (!run || !workspace || busy || dirty || run.status !== 'READY_TO_MATCH') return;
    const current = ++sequence.current; setBusy('Checking eligible plans'); setError(null); setSelected(null); setPrice(null);
    try { const value = await recommendAdvisor(run.runId, run.version, workspace.contextVersion);
      if (current === sequence.current) setRun(value);
    } catch (cause) { if (current === sequence.current) fail(cause); }
    finally { if (current === sequence.current) setBusy(''); }
  }

  async function review(candidate: Candidate) {
    if (!workspace || busy || dirty) return;
    const current = ++sequence.current; setBusy('Rechecking exact price'); setError(null); setPrice(null); setSelected(null);
    try {
      const checked = await previewQuote(workspace.contextVersion, candidate);
      if (!samePrice(checked, candidate.price))
        throw new AgentRequestError('Price changed. Confirm needs and match again.', 409, 'CATALOG_CHANGED');
      if (current === sequence.current) { setSelected(candidate); setPrice(checked); }
    } catch (cause) { if (current === sequence.current) fail(cause); }
    finally { if (current === sequence.current) setBusy(''); }
  }

  async function save() {
    if (!run || !selected || !price || !workspace || busy || dirty || run.status !== 'RECOMMENDED' || quoteLocked || quoteSubmitting.current) return;
    quoteSubmitting.current = true;
    const current = ++sequence.current; setBusy('Saving reviewed draft quote'); setError(null);
    try {
      const saved = await createQuote(workspace.contextVersion, selected, run.version,
        { runId: run.runId, version: run.version });
      if (current === sequence.current) { setQuoteLocked(true); onQuote(saved); }
    } catch (cause) { if (current === sequence.current) { fail(cause); if (cause instanceof AgentRequestError && cause.code === 'QUOTE_OUTCOME_UNKNOWN') setQuoteLocked(true); } }
    finally { quoteSubmitting.current = false; if (current === sequence.current) setBusy(''); }
  }

  return <section className="p3-commercial p3-advisor" aria-labelledby="p3-advisor-title">
    <header><p className="p3-eyebrow">AI PRODUCT ADVISOR</p><h2 id="p3-advisor-title">Find the right subscription</h2>
      <p>Describe the need or enter it directly. Review every inferred detail before matching. Core CRM decides eligibility and price; no order or service is created here.</p></header>
    {!workspace?.customer || !workspace.account ? <div className="p3-card p3-commercial-empty"><h3>Select a customer and account first</h3>
      <p>Advice applies to one billing account at a time.</p><button type="button" className="p3-secondary" onClick={onSelectCustomer}>Find customer</button></div> : <>
      <div className="p3-advisor-modes"><span>{workspace.customer.customerRef} · {workspace.account.accountRef} · {workspace.account.type}</span>
        <button type="button" className="p3-text-action" onClick={onManual}>Use deterministic matching</button></div>
      <form className="p3-card p3-advisor-message" onSubmit={ask}><label htmlFor="p3-advisor-message">Describe subscription needs</label>
        <textarea id="p3-advisor-message" rows={3} maxLength={4000} value={message} disabled={!active || !!busy}
          onChange={(event) => setMessage(event.target.value)} placeholder="One postpaid line, 60 GB, basic OTT, gross budget ₹600 per month" />
        <button type="submit" className="p3-secondary" disabled={!active || !!busy || !message.trim()}>Ask Advisor</button></form>
      {run && <div className="p3-card p3-advisor-state" role="status"><strong>{dirty && run.status !== 'NEEDS_CLARIFICATION' ? 'NEEDS CHANGED — CONFIRM AGAIN' : run.status.replaceAll('_', ' ')}</strong>
        <span>Version {run.version} · {run.executionMode.replaceAll('_', ' ').toLowerCase()}</span>
        {run.question && <p>{run.question}</p>}
        {run.status === 'INCONCLUSIVE' && <p>AI or Core CRM could not complete this step. You can confirm structured needs or use deterministic matching.</p>}
        {run.status === 'NO_MATCH' && <p>No eligible plan meets the confirmed needs. Change a requirement deliberately and confirm again.</p>}
        {run.status === 'PARTIAL' && <p>The match search reached its limit; no best-plan claim is made.</p>}
        {run.reason === 'CATALOG_CHANGED' && <p>The catalog changed. Confirm needs and run a new match.</p>}</div>}
      <form className="p3-card p3-commercial-form" onSubmit={confirm}><h3>Review and confirm needs</h3>
        <p>Model suggestions are unconfirmed. This form is the CSR’s explicit assessment.</p>
        <div className="p3-commercial-fields"><label>Gross budget (INR)<input value={budget} inputMode="decimal" placeholder="600.00"
          onChange={(event) => edit(() => setBudget(event.target.value))} required /></label>
          <label>Budget covers<select value={basis} onChange={(event) => edit(() => setBasis(event.target.value as typeof basis))} required>
            <option value="">Choose period</option><option value="RECURRING">Recurring {workspace.account.type === 'PREPAID' ? 'per 30 days' : 'per month'}</option>
            <option value="FIRST_PERIOD">First period including fees</option></select></label>
          <label>Number of lines<select value={lines.length} onChange={(event) => edit(() => setLines(Array.from(
            { length: Number(event.target.value) }, (_, index) => lines[index] ?? blank())))}>
            {[1, 2, 3, 4].map((count) => <option value={count} key={count}>{count}</option>)}</select></label></div>
        <div className="p3-commercial-lines">{lines.map((line, index) => <fieldset key={index}><legend>Line {index + 1}</legend>
          <label>Required data GB (whole GB)<input inputMode="decimal" value={line.data} required placeholder="60"
            onChange={(event) => edit(() => setLines((current) => current.map((item, at) => at === index ? { ...item, data: event.target.value } : item)))} /></label>
          <label>OTT need<select value={line.ott} onChange={(event) => edit(() => setLines((current) => current.map((item, at) =>
            at === index ? { ...item, ott: event.target.value as Line['ott'] } : item)))}>
            <option value="ANY">No requirement</option><option value="NONE">Exclude OTT</option><option value="BASIC">At least Basic</option><option value="PREMIUM">Premium</option></select></label>
        </fieldset>)}</div>
        {lines.length >= 3 && <div className="p3-commercial-checks"><label><input type="checkbox" checked={shared}
          onChange={(event) => edit(() => setShared(event.target.checked))} /> Accept shared family data</label>
          <label><input type="checkbox" checked={quota} onChange={(event) => edit(() => setQuota(event.target.checked))} /> Require independent line quotas</label></div>}
        <div className="p3-commercial-checks"><label><input type="checkbox" checked={roaming}
          onChange={(event) => edit(() => setRoaming(event.target.checked))} /> Require demo zone A roaming</label></div>
        {roaming && <div className="p3-commercial-fields"><label>Trip days<input value={days} inputMode="numeric" required
          onChange={(event) => edit(() => setDays(event.target.value))} /></label><label>Roaming data GB<input value={tripData} inputMode="numeric" required
          onChange={(event) => edit(() => setTripData(event.target.value))} /></label></div>}
        <button type="submit" className="p3-primary" disabled={!active || !!busy}>Confirm these needs</button>
      </form>
      {run?.status === 'READY_TO_MATCH' && !dirty && <button type="button" className="p3-primary p3-advisor-action" disabled={!active || !!busy}
        onClick={() => void recommend()}>Find eligible plans</button>}
      {busy && <p className="p3-commercial-status" role="status">{busy}…</p>}
      {error && <div className="p3-catalog-alert" role="alert"><strong>{error.message}</strong>
        {error.correlationId && <small>Reference: {error.correlationId}</small>}</div>}
      {run?.status === 'RECOMMENDED' && !dirty && <div className="p3-commercial-results"><h3>Core CRM recommendations</h3>
        {run.candidates.map((candidate) => <article className="p3-card p3-commercial-candidate" key={candidate.candidateRef}>
          <div><span className="p3-catalog-ref">{candidate.rank === 1 ? 'RECOMMENDED' : `ALTERNATIVE ${candidate.rank}`}</span><h4>{candidate.label}</h4></div>
          <p>{candidate.verifiedBenefits.join(' · ')}</p>
          <p><strong>₹{candidate.price.recurringTotal}</strong> {candidate.price.recurringPeriod === 'MONTH' ? 'per month' : 'per 30 days'}
            {' · '}₹{candidate.price.firstPeriodTotal} first period including fees</p>
          {candidate.unmetPreferences.length > 0 && <p>Unmet preferences: {candidate.unmetPreferences.join(', ')}</p>}
          <button type="button" className="p3-secondary" disabled={!!busy} onClick={() => void review(candidate)}>Review exact price</button>
        </article>)}</div>}
      {selected && price && !dirty && <div className="p3-card p3-commercial-review"><h3>Review {selected.label} draft quote</h3>
        <p>Catalog {price.catalogRevision}. Saving is an explicit CSR action and creates only a draft quote.</p>
        <PriceView price={price} /><button type="button" className="p3-primary" disabled={!!busy || quoteLocked} onClick={() => void save()}>Save reviewed draft quote</button></div>}
    </>}
  </section>;
}
