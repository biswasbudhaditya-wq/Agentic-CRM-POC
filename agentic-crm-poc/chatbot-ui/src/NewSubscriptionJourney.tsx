import { useEffect, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import { readAdvisor } from './advisorApi';
import { AdvisorWizard } from './AdvisorWizard';
import { CommercialWorkspace, PriceView } from './CommercialWorkspace';
import { createQuote, previewQuote, samePrice, type Candidate, type Price, type Quote } from './commercialApi';
import type { WorkspaceContext } from './workspaceApi';

/** Only references cross the handoff. The candidate is reread from the owning session. */
export type SubscriptionCandidate = { runId: string; version: number; contextVersion: number; candidateRef: string };
type Props = { workspace: WorkspaceContext; active: boolean; blocked: string; candidate: SubscriptionCandidate | null;
  onQuote: (quote: Quote) => void; onResume: (id: string) => void; onCancel: () => void; onAccounts: () => void;
  onExpired: (error: AgentRequestError) => void; guard: (action: () => void) => void; onBusy: (busy: boolean) => void };

export function NewSubscriptionJourney({ workspace, active, blocked, candidate, onQuote, onResume, onCancel,
  onAccounts, onExpired, guard, onBusy }: Props) {
  const [mode, setMode] = useState<'matching' | 'advisor' | 'candidate' | null>(candidate ? 'candidate' : null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, [mode]);
  return <section className="cws-journey" aria-label="New subscription journey">
    <header className="p3-card"><p className="p3-eyebrow">NEW SUBSCRIPTION</p>
      <h2 ref={title} tabIndex={-1}>Account and needs → plan and quote → confirm order → fulfilment</h2>
      <p>{workspace.customer?.customerRef} · {workspace.account?.accountRef ?? 'Choose an account'} · {workspace.account?.type}</p>
      <p>Saving a quote creates a draft. Confirming the reviewed order starts simulated fulfilment; inventory is activated only after completion.</p>
      <div className="p3-live-actions"><button type="button" className="p3-secondary" onClick={onCancel}>Back to subscriptions</button>
        {workspace.quote && <button type="button" className="p3-secondary" disabled={!active || !!blocked}
          onClick={() => guard(() => onResume(workspace.quote!.id))}>Resume saved quote review</button>}</div>
    </header>
    {blocked ? <div className="p3-card" role="status"><h3>Subscription creation is paused</h3><p>{blocked}</p>
      {!workspace.account && <button className="p3-secondary" onClick={onAccounts}>Choose billing account</button>}</div> : <>
      <div className="p3-card cws-journey-modes"><h3>Choose how to prepare the subscription</h3>
        <p>A new configuration replaces the current review only when you explicitly save a new quote. Changing Advisor needs invalidates its dependent quote.</p>
        <div className="p3-live-actions"><button className="p3-secondary" aria-pressed={mode === 'matching'} disabled={mode === 'matching'}
          onClick={() => guard(() => setMode('matching'))}>Match plans with structured needs</button>
          <button className="p3-secondary" aria-pressed={mode === 'advisor'} disabled={mode === 'advisor'}
            onClick={() => guard(() => setMode('advisor'))}>Use Product Advisor</button></div>
      </div>
      {mode === 'matching' && <CommercialWorkspace workspace={workspace} active={active} quoteId={null}
        onQuote={onQuote} onSelectCustomer={onAccounts} onExpired={onExpired} onBusy={onBusy} />}
      {mode === 'advisor' && <AdvisorWizard workspace={workspace} active={active} onQuote={onQuote}
        onSelectCustomer={onAccounts} onExpired={onExpired} onManual={() => guard(() => setMode('matching'))} onBusy={onBusy} />}
      {mode === 'candidate' && candidate && <CandidateQuoteReview workspace={workspace} reference={candidate}
        active={active} onQuote={onQuote} onExpired={onExpired} onBusy={onBusy} />}
    </>}
  </section>;
}

function CandidateQuoteReview({ workspace, reference, active, onQuote, onExpired, onBusy }: {
  workspace: WorkspaceContext; reference: SubscriptionCandidate; active: boolean;
  onQuote: (quote: Quote) => void; onExpired: (error: AgentRequestError) => void; onBusy: (busy: boolean) => void;
}) {
  const [candidate, setCandidate] = useState<Candidate | null>(null), [price, setPrice] = useState<Price | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [uncertain, setUncertain] = useState(false);
  const sequence = useRef(0), submitting = useRef(false);
  useEffect(() => { onBusy(busy); return () => onBusy(false); }, [busy, onBusy]);
  function fail(cause: unknown) {
    const e = cause instanceof AgentRequestError ? cause : new AgentRequestError('Could not verify the selected product.', 0);
    setError(e.message); if (e.status === 401) onExpired(e);
    if (e.code === 'QUOTE_OUTCOME_UNKNOWN') setUncertain(true);
  }
  useEffect(() => {
    const current = ++sequence.current;
    setCandidate(null); setPrice(null); setError(''); setBusy(true);
    void (async () => {
      if (!active || reference.contextVersion !== workspace.contextVersion)
        throw new AgentRequestError('The workspace changed. Request and review current recommendations again.', 409);
      const run = await readAdvisor(reference.runId);
      const selected = run.candidates.find(c => c.candidateRef === reference.candidateRef);
      if (run.contextVersion !== reference.contextVersion || run.version !== reference.version || run.status !== 'RECOMMENDED' || !selected)
        throw new AgentRequestError('This recommendation is stale. Confirm needs and find plans again.', 409);
      const checked = await previewQuote(workspace.contextVersion, selected);
      if (!samePrice(checked, selected.price))
        throw new AgentRequestError('Price changed. Confirm needs and find plans again.', 409);
      if (sequence.current === current) { setCandidate(selected); setPrice(checked); }
    })().catch(e => { if (sequence.current === current) fail(e); })
      .finally(() => { if (sequence.current === current) setBusy(false); });
    return () => { sequence.current++; };
  }, [workspace.contextVersion, reference, active]);
  async function save() {
    if (!candidate || !price || !active || busy || submitting.current || uncertain) return;
    submitting.current = true; setBusy(true); setError(''); const current = sequence.current;
    try {
      const quote = await createQuote(workspace.contextVersion, candidate, reference.version,
        { runId: reference.runId, version: reference.version });
      if (current === sequence.current) { setUncertain(true); onQuote(quote); }
    } catch (e) { if (current === sequence.current) fail(e); }
    finally { submitting.current = false; if (current === sequence.current) setBusy(false); }
  }
  return <section className="p3-card p3-commercial p3-commercial-review cws-candidate-review" aria-label="Contextual product quote review">
    <h3>Review {candidate?.label ?? 'selected product'} draft quote</h3>
    <p>Rechecked against the current session, confirmed needs and Core CRM price. Saving creates a draft quote only.</p>
    {busy && <p role="status">Verifying the product and exact price…</p>}
    {error && <p role="alert">{error}</p>}
    {candidate && price && <><p>{candidate.verifiedBenefits.join(' · ')}</p>
      {candidate.unmetPreferences.length > 0 && <p>Unmet optional preferences: {candidate.unmetPreferences.join(', ')}</p>}
      <PriceView price={price} />
      <button className="p3-primary" disabled={!active || busy || uncertain} onClick={() => void save()}>Save reviewed draft quote</button></>}
    {uncertain && <p>Do not save again automatically. Return to subscriptions and check the saved quote in this session before preparing another configuration.</p>}
  </section>;
}
