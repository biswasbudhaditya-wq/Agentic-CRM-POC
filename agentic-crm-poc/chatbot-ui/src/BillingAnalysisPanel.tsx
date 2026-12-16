import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AgentRequestError } from './agentApi';
import { analyzeBilling, type BillingAnalysis, type BillingCategory, type BillingObjective } from './billingAnalysisApi';
import type { WorkspaceContext } from './workspaceApi';

type Props = { workspace: WorkspaceContext | null; active: boolean; onExpired: (error: AgentRequestError) => void };
const categoryNames: Record<BillingCategory, string> = {
  ROAMING_USAGE: 'Roaming usage', DISCOUNT: 'Discount', RECURRING: 'Recurring charge', OTHER: 'Other',
};
const objectives: { value: BillingObjective; label: string }[] = [
  { value: 'FULL_COMPARISON', label: 'Explain the bill change' },
  { value: 'CATEGORY', label: 'Examine a charge category' },
  { value: 'EVIDENCE_GAPS', label: 'Show evidence gaps' },
  { value: 'HYPOTHETICAL_EXCLUSION', label: 'Calculate a hypothetical exclusion' },
];

export function BillingAnalysisPanel({ workspace, active, onExpired }: Props) {
  const [objective, setObjective] = useState<BillingObjective>('FULL_COMPARISON');
  const [category, setCategory] = useState<BillingCategory>('ROAMING_USAGE');
  const [result, setResult] = useState<BillingAnalysis | null>(null);
  const [error, setError] = useState<AgentRequestError | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const epoch = useRef(0);
  const customer = workspace?.customer?.id;
  const account = workspace?.account?.id;
  const version = workspace?.contextVersion;
  const scope = `${customer ?? ''}:${account ?? ''}:${version ?? -1}:${active}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;

  useEffect(() => {
    controller.current?.abort(); epoch.current += 1;
    setResult(null); setError(null); setBusy(false);
    return () => { controller.current?.abort(); epoch.current += 1; };
  }, [scope]);

  function changeObjective(next: BillingObjective) { setObjective(next); setResult(null); setError(null); }
  function changeCategory(next: BillingCategory) { setCategory(next); setResult(null); setError(null); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || !customer || !account || version === undefined || busy) return;
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    const requestEpoch = ++epoch.current, requestScope = scope;
    const selectedCategory = objective === 'CATEGORY' || objective === 'HYPOTHETICAL_EXCLUSION' ? category : null;
    setBusy(true); setError(null); setResult(null);
    try {
      const analysis = await analyzeBilling(customer, account, version, objective, selectedCategory, request.signal);
      if (request.signal.aborted || requestEpoch !== epoch.current || requestScope !== currentScope.current) return;
      setResult(analysis);
    } catch (cause) {
      if (request.signal.aborted || requestEpoch !== epoch.current || requestScope !== currentScope.current) return;
      const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Billing analysis failed.', 0);
      setError(problem);
      if (problem.status === 401) onExpired(problem);
    } finally {
      if (requestEpoch === epoch.current && requestScope === currentScope.current) setBusy(false);
    }
  }

  const needsCategory = objective === 'CATEGORY' || objective === 'HYPOTHETICAL_EXCLUSION';
  const evidenceByRef = new Map(result?.evidence.map((source) => [source.ref, source]) ?? []);
  const changes = result?.comparison?.changes ?? [];
  return <section className="p3-card p3-billing-analysis" aria-label="Billing analysis">
    <div className="p3-card-head"><div><p className="p3-eyebrow">READ ONLY · RULES · NO MODEL CALL</p>
      <h2>Bill comparison</h2><p>Compare the selected account’s latest finalized bills using recorded charge evidence.</p>
    </div></div>
    {!customer || !account ? <p>Select a customer and billing account to compare bills.</p> : <>
      <p><strong>Scope:</strong> {workspace?.customer?.customerRef} · {workspace?.account?.accountRef}</p>
      <form className="p3-billing-form" onSubmit={(event) => void submit(event)}>
        <label htmlFor="billing-objective">Question</label>
        <select id="billing-objective" value={objective} disabled={!active || busy}
          onChange={(event) => changeObjective(event.target.value as BillingObjective)}>
          {objectives.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        {needsCategory && <><label htmlFor="billing-category">Charge category</label>
          <select id="billing-category" value={category} disabled={!active || busy}
            onChange={(event) => changeCategory(event.target.value as BillingCategory)}>
            {Object.entries(categoryNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></>}
        <button type="submit" className="p3-primary" disabled={!active || busy}>{busy ? 'Checking evidence…' : 'Run rules comparison'}</button>
      </form>
      {busy && <p role="status">Reading bill comparison and evidence…</p>}
      {error && <div className="p3-catalog-alert" role="alert"><strong>{error.message}</strong>
        {error.correlationId && <small>Reference: {error.correlationId}</small>}</div>}
      {result && <div className="p3-billing-result" role="status">
        <p className="p3-eyebrow">DETERMINISTIC RESULT · {result.status.replaceAll('_', ' ')}</p>
        <h3>{result.status === 'EXPLAINED' ? 'Bill change reconciled' : result.status === 'PARTIAL' ?
          'Some evidence remains unresolved' : result.status === 'NO_INCREASE' ? 'No bill increase' :
          'Comparison could not be verified'}</h3>
        {result.comparison ? <>
          <p>{result.comparison.previous.invoiceRef} · INR {result.comparison.previous.totalAmount} →{' '}
            {result.comparison.current.invoiceRef} · INR {result.comparison.current.totalAmount}</p>
          <div className="p3-billing-amounts"><div><small>Signed change</small><strong>INR {result.comparison.delta}</strong></div>
            <div><small>Explained</small><strong>INR {result.explainedDelta}</strong></div>
            <div><small>Unexplained</small><strong>INR {result.unexplainedDelta}</strong></div></div>
          {result.category && <p><strong>{categoryNames[result.category]} focus:</strong> signed change INR {result.focusDelta}.
            All changed components remain in the overall reconciliation.</p>}
          {changes.length > 0 && <><h4>Changed components</h4><ul className="p3-order-list">
            {result.priorityChangeRefs.map((ref) => {
              const index = Number(ref.slice(1)) - 1;
              const change = changes[index];
              const finding = result.findings.find((item) => item.changeRef === ref);
              if (!change) return null;
              return <li key={ref}><span><strong>{change.label}</strong> · {categoryNames[change.category]} · INR {change.changeAmount}
                <small>{finding?.state === 'CONFIRMED' ? ` · Verified: ${finding.causeCode.replaceAll('_', ' ')}` : ' · Unverified'}</small></span></li>;
            })}</ul></>}
          {result.evidence.length > 0 && <><h4>Verified evidence</h4><ul className="p3-order-list">
            {result.findings.flatMap((finding) => finding.evidenceRefs.map((ref) => {
              const source = evidenceByRef.get(ref);
              return source && <li key={ref}><span><strong>{source.displayRef}</strong> · {source.type.replaceAll('_', ' ')}<br />{source.summary}</span></li>;
            }))}</ul></>}
          {result.gaps.length > 0 && <><h4>Evidence gaps ({result.gaps.length})</h4><ul className="p3-order-list">
            {result.gaps.map((gap) => <li key={gap.changeRef}><span>{categoryNames[gap.category]} · INR {gap.amount} · {gap.outcome.replaceAll('_', ' ')}
              <small> · Expected: {gap.requiredSources.length ? gap.requiredSources.join(', ').replaceAll('_', ' ') : 'No supported evidence read'}</small>
            </span></li>)}</ul></>}
          {result.hypothetical && <div className="p3-billing-hypothetical"><h4>Hypothetical arithmetic only</h4>
            <p>Exclude recorded {categoryNames[result.hypothetical.category].toLowerCase()} lines: INR {result.hypothetical.excludedCurrentAmount}.</p>
            <p>Calculated current total: <strong>INR {result.hypothetical.hypotheticalCurrentTotal}</strong> · signed change: <strong>INR {result.hypothetical.hypotheticalDelta}</strong>.</p>
            <p>{result.hypothetical.label}</p></div>}
        </> : <p>No verified comparison or hypothetical value is available. {result.reason.replaceAll('_', ' ')}.</p>}
        <small>Reason: {result.reason.replaceAll('_', ' ')} · {result.crmReads} CRM reads · {result.modelCalls} model calls · Reference: {result.correlationId}</small>
      </div>}
    </>}
  </section>;
}
