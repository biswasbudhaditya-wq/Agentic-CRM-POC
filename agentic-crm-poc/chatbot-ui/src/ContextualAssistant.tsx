import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Draft } from './crmRecords';
import { AgentRequestError } from './agentApi';
import { actionContextual, readContextual, startContextual, turnContextual, contextualAvailability, type ContextualAction, type ContextualRun } from './contextualApi';
import { getWorkspace, type WorkspaceContext } from './workspaceApi';
import { readPendingOrder } from './orderApi';
import './contextualAssistant.css';
import { ContextualBillingResult, ContextualOrderResult } from './ContextualInvestigationCards';
import { ContextualNeedsReview } from './ContextualNeedsReview';
import { ContextualCatalogFacts } from './ContextualCatalogFacts';
import type { SubscriptionCandidate } from './NewSubscriptionJourney';
import type { Needs } from './commercialApi';
import {VoiceInput} from './VoiceInput';
import type { CustomerCardTarget } from './customerWorkspaceRead';

type Props = { workspace: WorkspaceContext | null; active: boolean; visible?: boolean; registrationMode?: boolean; scopeLocked: boolean;
  guard: (action: () => void) => void; onWorkspace: (context: WorkspaceContext) => void; onExpired: (error: AgentRequestError) => void; onScopeBusy: (busy: boolean) => void;
  onSubscription: (candidate: SubscriptionCandidate) => void;
  onOpenCustomer: (target: CustomerCardTarget) => void;
  onDraft: (draft: Draft) => void; onOpenRegistration: () => void; onCloseRegistration: () => void; registrationPanel: ReactNode; registrationComplete: boolean; registrationDiscarded?: number };

export function ContextualAssistant({ workspace, active, visible = true, registrationMode = false, scopeLocked, guard, onWorkspace, onExpired, onScopeBusy, onSubscription, onOpenCustomer, onDraft, onOpenRegistration, onCloseRegistration, registrationPanel, registrationComplete, registrationDiscarded = 0 }: Props) {
  const [input,setInput] = useState('');
  const [run,setRun] = useState<ContextualRun | null>(null);
  const [busy,setBusy] = useState(false);
  const [voiceBusy,setVoiceBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [previousRequest,setPreviousRequest] = useState<{ message: string; scope: string } | null>(null);
  const [enabled,setEnabled]=useState<boolean|null>(null);
  const [pending,setPending] = useState<{ body: object; kind: 'start' | 'turn' | 'action'; id?: string; scopeChange?: boolean } | null>(null);
  const live = useRef<ContextualRun | null>(null);
  const context = useRef(workspace?.contextVersion);
  const previousWorkspace = useRef(workspace);
  const sequence = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const scopeVersion = workspace?.contextVersion;
  useEffect(()=>{onScopeBusy(busy||voiceBusy);return()=>onScopeBusy(false);},[busy,voiceBusy,onScopeBusy]);
  const locked = scopeLocked || !!readPendingOrder() || enabled!==true;
  useEffect(()=>{if(!active)return;const c=new AbortController();void contextualAvailability(c.signal).then(setEnabled).catch(()=>{if(!c.signal.aborted){setEnabled(false);setNotice('AI Assistance is unavailable. Existing CRM and trusted recovery remain available.');}});return()=>c.abort();},[active]);
  useEffect(() => {
    const prior = previousWorkspace.current;
    previousWorkspace.current = workspace;
    if (context.current !== scopeVersion) {
      context.current = scopeVersion;
      if (!prior) return;
      const message = input.trim() ? input : live.current?.originalMessage;
      if (message) setPreviousRequest({message,scope: [prior?.customer ? `${prior.customer.fullName} · ${prior.customer.customerRef}` : 'No customer selected',prior?.account?.accountRef ?? 'No account selected'].join(' · ')});
      setInput('');
      setNotice('Customer or account changed. Enter a new request, or explicitly reuse the previous request after reviewing its customer details.');
      if (sending.current || live.current && live.current.scope.contextVersion !== scopeVersion) {
        sequence.current++;abort.current?.abort();sending.current=false;onScopeBusy(false);
        live.current=null;setRun(null);setBusy(false);setPending(null);setError('');
      }
    }
  },[workspace,scopeVersion]);
  useEffect(() => {
    if (!active) { sequence.current++;abort.current?.abort();sending.current=false;onScopeBusy(false);live.current=null;setRun(null);setBusy(false);setPending(null);setInput('');setPreviousRequest(null); }
  },[active]);
  useEffect(() => {
    if(registrationComplete){sequence.current++;abort.current?.abort();sending.current=false;onScopeBusy(false);live.current=null;setRun(null);setBusy(false);setPending(null);setInput('');setNotice('Registration confirmed by Core CRM.');}
  },[registrationComplete,onScopeBusy]);
  useEffect(() => {
    if (registrationDiscarded) {
      sequence.current++;abort.current?.abort();sending.current=false;onScopeBusy(false);live.current=null;
      setRun(null);setBusy(false);setPending(null);setInput('');setPreviousRequest(null);setError('');
      setNotice('Registration discarded. You can ask another question or start a new registration.');
    }
  },[registrationDiscarded,onScopeBusy]);
  useEffect(() => () => { sequence.current++;abort.current?.abort();onScopeBusy(false); },[onScopeBusy]);

  async function accept(next: ContextualRun, token: number, signal: AbortSignal) {
    if (token !== sequence.current || signal.aborted) return;
    if (next.state === 'RUNNING') {
      live.current=next;
      setRun(next.scope.contextVersion === context.current ? next : {...next,cards:[]});
    } else {
      const verified = await getWorkspace(signal);
      if (token !== sequence.current || signal.aborted) return;
      if (verified.contextVersion !== next.scope.contextVersion) throw new AgentRequestError('Customer or account changed. Review the current context.',409,'STALE_CONTEXT');
      live.current=next;setRun(next);context.current=verified.contextVersion;onWorkspace(verified);
      for(const card of next.cards)if(card.kind==='REGISTRATION_REFERENCE')onDraft(card.data.draft);
    }
  }
  async function execute(attempt: NonNullable<typeof pending>) {
    if (sending.current || !active || !workspace) return;
    sending.current=true;setBusy(true);setError('');setNotice('');setPending(attempt);
    onScopeBusy(true);
    abort.current?.abort();const controller=new AbortController();abort.current=controller;
    const token=++sequence.current;
    try {
      let next = attempt.kind === 'start' ? await startContextual(attempt.body,controller.signal) : attempt.kind === 'turn' ?
        await turnContextual(attempt.id!,attempt.body,controller.signal) : await actionContextual(attempt.id!,attempt.body,controller.signal);
      await accept(next,token,controller.signal);
      const deadline=Date.now()+32000;
      while (next.state === 'RUNNING' && token === sequence.current && !controller.signal.aborted) {
        if (Date.now()>deadline) throw new AgentRequestError('Assistance reached its waiting limit. Check the current request or stop assistance.',0);
        await new Promise(resolve=>setTimeout(resolve,250));
        next=await readContextual(next.runId,controller.signal);
        await accept(next,token,controller.signal);
      }
      if (token===sequence.current) { setPending(null);setInput(''); }
    } catch (failure) {
      if (token!==sequence.current || controller.signal.aborted) return;
      const e = failure instanceof AgentRequestError ? failure : new AgentRequestError('Assistance is unavailable.',0);
      if (e.status===401) { onExpired(e); return; }
      setError(e.message);
      if (e.status!==0) setPending(null);
      if (e.code==='STALE_CONTEXT') {
        live.current=null;setRun(null);setPending(null);
        void getWorkspace().then(onWorkspace).catch(()=>{});
      }
    } finally { if (token===sequence.current) { sending.current=false;setBusy(false);onScopeBusy(false); } }
  }
  function submit(event: FormEvent) {
    event.preventDefault();const message=input.trim();
    if (!message || !workspace || busy || voiceBusy || pending || locked) return;
    const current=live.current;
    const newRegistration=/\b(register|new customer|new draft)\b/i.test(message)&&!/\b(status|review|show|read|update|correct|edit)\b/i.test(message);
    const productReview=current?.cards.some(c=>c.kind==='PRODUCT_NEEDS'||c.kind==='PRODUCT_RESULTS');
    const productCorrection=/^(?:(?:make|change|set|reduce|increase)\s+)?(?:the\s+)?(?:budget|data|ott)\b|^(?:remove|drop)\s+(?:the\s+)?ott\b/i.test(message);
    const reference=/\b(his|her|their|that charge|this charge|other plan|alternative plan|same customer)\b|^(?:go )?back\b|^(?:make|change|set)\s+(?:it|that)\b/i.test(message);
    const continuing = current && !newRegistration && !['CANCELLED','EXPIRED','FAILED'].includes(current.state) && (reference||productCorrection||(!productReview&&['NEEDS_SCOPE','NEEDS_DETAILS','NEEDS_REVIEW'].includes(current.state)));
    const body = { message, contextVersion:workspace.contextVersion,clientRequestId:crypto.randomUUID(),
      ...(continuing ? {expectedRunVersion:current.version} : {}) };
    const attempt = {kind:continuing ? 'turn' as const : 'start' as const,id:continuing?current.runId:undefined,body};
    guard(()=>void execute(attempt));
  }
  function choose(action: ContextualAction, choiceId?: string, needs?:Omit<Needs,'version'>) {
    if (!workspace || !run || busy || voiceBusy || pending) return;
    if(action.kind==='OPEN_REGISTRATION'){onOpenRegistration();return;}
    if (scopeLocked || readPendingOrder()) { setNotice('Complete or verify the pending CRM operation before changing scope. Its recovery reference is retained.');return; }
    const attempt={kind:'action' as const,id:run.runId,scopeChange:action.kind==='SELECT_CUSTOMER'||action.kind==='SELECT_ACCOUNT',body:{actionId:action.actionId,...(choiceId?{choiceId}:{}),...(needs?{needs}:{}),
      contextVersion:workspace.contextVersion,expectedRunVersion:run.version,clientRequestId:crypto.randomUUID()}};
    guard(()=>void execute(attempt));
  }
  async function stop() {
    const current=live.current;const action=current?.actions.find(a=>a.kind==='CANCEL_ASSISTANCE');
    const token=++sequence.current;abort.current?.abort();sending.current=true;setBusy(true);
    if (!current || !action) { sending.current=false;setBusy(false);onScopeBusy(false);setNotice('Stopped waiting. The original request may still finish; recover it before retrying. No registration confirmation was sent.');return; }
    try {
      const latest=await readContextual(current.runId);
      if (token!==sequence.current) return;
      const offered=latest.actions.find(a=>a.kind==='CANCEL_ASSISTANCE');
      if (!offered) { await accept(latest,token,new AbortController().signal);setPending(null);return; }
      const result=await actionContextual(latest.runId,{actionId:offered.actionId,contextVersion:latest.scope.contextVersion,
        expectedRunVersion:latest.version,clientRequestId:crypto.randomUUID()});
      if (token!==sequence.current) return;
      await accept(result,token,new AbortController().signal);setPending(null);setNotice('Assistance stopped. Pending CRM transaction recovery is preserved.');
    } catch (e) { if(token===sequence.current)setError(e instanceof Error?e.message:'Could not confirm cancellation. Retry the original read request.'); }
    finally {if(token===sequence.current){sending.current=false;setBusy(false);onScopeBusy(false);}}
  }
  return <section className="p3-card p3-contextual" aria-labelledby="contextual-title">
    <div className="p3-card-head"><div><p className="p3-eyebrow">AI ASSISTANCE</p><h2 id="contextual-title">One request, in context</h2>
      <p>Search customers, review registration, find eligible products, investigate billing and review orders here. Trusted business actions keep their explicit review.</p></div>
      <span className="ca-state">{enabled===false?'Disabled':run?.state === 'COMPLETED' ? run.cards.some(c=>['CUSTOMER_DETAIL','ACCOUNT_LIST','SUBSCRIPTION_LIST','SUBSCRIPTION_DETAIL'].includes(c.kind))?'Customer request complete':run.cards.some(c=>['INVOICE_DETAIL','INVOICE_LIST','CATALOG_FACTS','BILLING_ANALYSIS','ORDER_ASSISTANCE','ORDER_LIST'].includes(c.kind))?'Request complete':'Scope preparation complete' : run ? run.state.replaceAll('_',' ') : active ? 'Ready' : 'Session unavailable'}</span></div>
    <p className="ca-scope">{registrationMode && 'Workspace for other CRM tasks: '}{workspace?.customer?.customerRef ?? 'No customer selected'} · {workspace?.account?.accountRef ?? 'No account selected'}{registrationMode && '. Not used for new customer registration.'}</p>
    {enabled===false&&<p className="ca-notice">AI Assistance is disabled. Use existing CRM workflows; trusted transaction recovery remains available.</p>}
    {(scopeLocked||!!readPendingOrder()) && <p className="ca-notice">A CRM operation or confirmation is pending. Scope changes are paused; its recovery reference is retained.</p>}
    {run && <div className="ca-conversation"><p className="ca-request">{run.activeMessage}</p>
      {run.activeMessage!==run.originalMessage&&<details><summary>Initial request in this conversation</summary><p>{run.originalMessage}</p></details>}
      {run.plan&&<div className="ca-plan"><h3>Linked request progress</h3><p>Steps use separate verified snapshots. Invoice amounts are not a plan budget; product needs still require review.</p><ol>{run.plan.steps.map(s=><li key={s.step}>{s.domain}: {s.status.replaceAll('_',' ')} · {s.objective}</li>)}</ol></div>}
      <div aria-live="polite">{run.cards.map(card=><article key={card.cardId} className="ca-result"><h3>{card.title}</h3><p>{card.summary}</p>
        {card.kind==='LIMITATION' && card.data.nextStep && <><p className="ca-muted">{card.data.nextStep}</p><small>Code: {card.data.code} · Reference: {run.correlationId}</small></>}
        {(card.kind==='CUSTOMER_CHOICES'||card.kind==='ACCOUNT_CHOICES')&&card.data.hasMore && <p className="ca-muted">Additional results exist. Refine the search or load more accounts.</p>}
        {card.kind==='CUSTOMER_DETAIL'&&<dl className="ca-facts"><dt>Customer</dt><dd>{card.data.customer.fullName} · {card.data.customer.customerRef}</dd><dt>Status</dt><dd>{card.data.customer.status}</dd><dt>Mobile</dt><dd>{card.data.customer.mobileMasked}</dd><dt>Email</dt><dd>{card.data.customer.email??'Not recorded'}</dd><dt>Primary address</dt><dd>{card.data.customer.address?Object.values(card.data.customer.address).filter(Boolean).join(', ')||'Not recorded':'Not recorded'}</dd><dt>Default account</dt><dd>{card.data.customer.defaultBillingAccount?.accountRef??'No default account recorded'}</dd></dl>}
        {card.kind==='CUSTOMER_DETAIL'&&<button type="button" className="p3-secondary ca-open-customer"
          disabled={busy||voiceBusy||!!pending||!active||locked||run.scope.contextVersion!==workspace?.contextVersion||
            card.data.customer.id!==workspace?.customer?.id||card.data.customer.customerRef!==workspace?.customer?.customerRef}
          onClick={()=>onOpenCustomer({id:card.data.customer.id,customerRef:card.data.customer.customerRef,contextVersion:run.scope.contextVersion})}>
          Open Customer 360</button>}
        {card.kind==='ACCOUNT_LIST'&&<><ul>{card.data.items.map(a=><li key={a.id}>{a.accountRef} · {a.type} · {a.status}{a.isDefault?' · Default':''}</li>)}</ul>{card.data.items.length===0&&<p>No billing accounts are recorded.</p>}</>}
        {card.kind==='SUBSCRIPTION_LIST'&&<ul>{card.data.items.map(s=><li key={s.id}>{s.productRef} · {s.status} · {s.basePlan?.offeringRef??'No base plan assigned'}</li>)}</ul>}
        {card.kind==='SUBSCRIPTION_DETAIL'&&<><p>{card.data.subscription.productRef} · {card.data.subscription.status} · {card.data.subscription.accountRef}</p><ul>{[...(card.data.subscription.basePlan?[card.data.subscription.basePlan]:[]),...card.data.subscription.products].filter((p,i,all)=>all.findIndex(other=>other.id===p.id)===i).map(p=><li key={p.id}>{p.productRef} · {p.offeringRef} · {p.status}<ul>{p.agreedPrices.map((price,i)=><li key={i}>{price.chargeCode}: {price.currency} {price.grossAmount} gross · {price.period??'one-time'}</li>)}</ul></li>)}</ul></>}
        {card.kind==='BILLING_ANALYSIS'&&<ContextualBillingResult data={card.data}/>}
        {card.kind==='ORDER_ASSISTANCE'&&<ContextualOrderResult data={card.data}/>}
        {card.kind==='ORDER_LIST'&&<ul>{card.data.items.map(o=><li key={o.id}>{o.orderRef} · {o.status} · version {o.version}</li>)}</ul>}
        {card.kind==='INVOICE_DETAIL'&&<><p>{card.data.invoice.invoiceRef} · {card.data.invoice.periodStart} to {card.data.invoice.periodEndExclusive} (exclusive) · FINALIZED</p><p><strong>Invoice total: INR {card.data.invoice.totalAmount}</strong></p>{card.data.chargeAnswers.map((a,i)=><div key={i}><strong>{a.label}: {a.amount===null?'Unavailable':a.currency+' '+a.amount}</strong><p>{a.note}</p>{a.lineIds.length>0&&<small>Recorded line IDs: {a.lineIds.join(', ')}</small>}</div>)}<ul className="ca-invoice-lines">{card.data.invoice.lines.map(l=><li key={l.id}>{l.label} · {l.category} · INR {l.amount}<small> · Line {l.id}</small></li>)}</ul></>}
        {card.kind==='INVOICE_LIST'&&<ul>{card.data.items.map(i=><li key={i.id}>{i.invoiceRef} · {i.periodStart} · INR {i.totalAmount}</li>)}</ul>}
        {card.kind==='CATALOG_FACTS'&&<ContextualCatalogFacts data={card.data}/>}
        {(card.kind==='PRODUCT_NEEDS'||card.kind==='PRODUCT_RESULTS')&&<><p>Advisor version {card.data.advisory.version} · {card.data.advisory.executionMode} · {card.data.advisory.reason}</p>{card.data.catalogRevision&&<p>Catalog revision: {card.data.catalogRevision}</p>}
          {card.data.advisory.status==='NO_MATCH'&&<p>No eligible configuration meets the confirmed requirements. No mandatory need was relaxed.</p>}
          {card.data.advisory.status==='PARTIAL'&&<p>Search limit reached. These results cannot establish the best plan.</p>}
          {card.data.highlightCandidateRef&&<p><strong>Requested alternative: {card.data.advisory.candidates.find(c=>c.candidateRef===card.data.highlightCandidateRef)?.label}</strong></p>}
          <ul>{card.data.advisory.candidates.map(c=><li key={c.candidateRef}><strong>{c.label}</strong><p>INR {c.price.recurringTotal} gross / {c.price.recurringPeriod} · INR {c.price.firstPeriodTotal} gross first period including fees</p><ul>{c.verifiedBenefits.map((b,i)=><li key={i}>{b}</li>)}</ul>{c.unmetPreferences.length>0&&<p>Unmet optional preferences: {c.unmetPreferences.join('; ')}</p>}
            {card.data.advisory.status === 'RECOMMENDED' && <button type="button" className="p3-secondary ca-start-subscription"
              disabled={busy || voiceBusy || !!pending || !active || locked || run.scope.contextVersion !== workspace?.contextVersion}
              onClick={() => onSubscription({ runId: card.data.advisory.runId, version: card.data.advisory.version,
                contextVersion: run.scope.contextVersion, candidateRef: c.candidateRef })}>Create subscription with {c.label}</button>}</li>)}</ul>
          {run.actions.some(a=>a.kind==='CONFIRM_NEEDS')&&<ContextualNeedsReview key={card.data.advisory.runId+':'+card.data.advisory.version} value={card.data.advisory} disabled={busy||voiceBusy||!!pending||!active||locked} onConfirm={needs=>choose(run.actions.find(a=>a.kind==='CONFIRM_NEEDS')!,undefined,needs)}/>}</>}
      </article>)}</div>
      <div className="ca-choices">{run.actions.filter(a=>!['CANCEL_ASSISTANCE','CONFIRM_NEEDS'].includes(a.kind)).map(action=><div key={action.actionId}>
        {action.choices.length>0 ? <fieldset disabled={busy || voiceBusy || !!pending || !active || locked}><legend>{action.label}</legend>
          {action.choices.map(c=><button type="button" className="p3-secondary" key={c.choiceId} onClick={()=>choose(action,c.choiceId)}>{c.label}</button>)}</fieldset> :
          <button type="button" className="p3-secondary" disabled={busy || voiceBusy || !!pending || !active || locked} onClick={()=>choose(action)}>{action.label}</button>}
      </div>)}</div>
      <p className="ca-muted">{run.actualMode==='MIXED'?'Deterministic reads and AI-assisted preparation · explicit needs review required':run.actualMode==='AI_ASSISTED'?'AI-assisted preparation · needs and trusted business actions require their explicit review':'Verified deterministic CRM reads and matching'}</p></div>}
    {registrationPanel&&<div className="ca-registration" aria-label="Contextual registration review"><p><strong>New customer registration</strong> · Creates a separate customer and default billing account.</p><button type="button" className="p3-secondary" disabled={busy||voiceBusy||scopeLocked||!!readPendingOrder()} onClick={onCloseRegistration}>Close registration review</button>{registrationPanel}</div>}
    {error && <p role="alert" className="p3-assistant-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {busy && <p role="status">{run?.cards.some(c=>c.kind==='LIMITATION'&&c.data.code==='MODEL_LOADING')?'AI model is loading. Your request is retained…':'Verifying the request and current context…'}</p>}
    {previousRequest && <details className="ca-result"><summary>Previous request · {previousRequest.scope}</summary>
      <p className="ca-request">{previousRequest.message}</p>
      <p>Review customer names and requirements before using this request in the current context. Reuse only copies the text; click Ask separately to send it.</p>
      <button type="button" className="p3-secondary" disabled={!active||busy||voiceBusy||!!pending||locked||!!input.trim()}
        onClick={()=>{setInput(previousRequest.message);setNotice('Previous request copied. Review customer names and requirements for the current customer before sending.');}}>Reuse previous request</button>
      {!!input.trim() && <p>Clear the current textbox before reusing the previous request.</p>}
      <button type="button" className="p3-secondary" onClick={()=>setPreviousRequest(null)}>Dismiss previous request</button>
    </details>}
    <form className="ca-composer" onSubmit={submit}><label htmlFor="ca-message">Describe the objective or answer the current clarification</label>
      <VoiceInput active={active && visible} disabled={busy||!!pending||locked} contextVersion={scopeVersion} hasTypedText={!!input.trim()} onBusy={setVoiceBusy} onExpired={onExpired} onScopeVerified={onWorkspace}
        onApply={(text,mode)=>{const next=mode==='replace'||!input.trim()?text:input.trimEnd()+'\n'+text;if(next.length>4000)return false;setInput(next);return true;}}>
        <textarea id="ca-message" maxLength={4000} rows={3} value={input} onChange={e=>setInput(e.target.value)} disabled={!active || busy || !!pending || locked}
          placeholder="Customer Hindol wants a postpaid line, 35 GB and basic OTT within ₹600 monthly" />
      </VoiceInput>
      <div className="p3-live-actions"><button type="submit" className="p3-primary" disabled={!active || busy || voiceBusy || !!pending || locked || !input.trim()}>Ask AI assistant</button>
        {busy && <button type="button" className="p3-secondary" onClick={()=>void stop()}>Stop assistance</button>}
        {pending && !busy && <button type="button" className="p3-secondary" onClick={()=>guard(()=>void execute(pending))}>Recover original read</button>}</div>
    </form>
  </section>;
}
