import type { ContextualCard } from './contextualApi';

type BillingData=Extract<ContextualCard,{kind:'BILLING_ANALYSIS'}>['data'];
type OrderData=Extract<ContextualCard,{kind:'ORDER_ASSISTANCE'}>['data'];
export function ContextualBillingResult({data}:{data:BillingData}) {
  const a=data.analysis,c=a.comparison;
  return <div className="ca-investigation">
    <p>{a.objective} · {a.category??'All categories'} · {a.mode} · {a.reason}</p>
    {data.quality==='PROVISIONAL_LEGACY_LIMITS'&&<p className="ca-notice">Provisional legacy AI result. Model priority and durable invoice revision quality gates remain open. The deterministic comparison is available below.</p>}
    {data.quality==='REVISION_BOUND_AI_CANDIDATE'&&<p className="ca-notice">Revision-bound candidate. The largest supported contributor is read first by a deterministic rule; AI may select subsequent reads. Core revisions and final revalidation protect the evidence. Independent quality acceptance remains pending.</p>}
    {c&&<dl className="ca-facts"><dt>Previous invoice</dt><dd>{c.previous.invoiceRef} · {c.previous.periodStart} · INR {c.previous.totalAmount}</dd><dt>Current invoice</dt><dd>{c.current.invoiceRef} · {c.current.periodStart} · INR {c.current.totalAmount}</dd><dt>Signed change</dt><dd>INR {c.delta}</dd><dt>Explained change</dt><dd>{a.explainedDelta===null?'Unknown':'INR '+a.explainedDelta}</dd><dt>Unexplained change</dt><dd>{a.unexplainedDelta===null?'Unknown':'INR '+a.unexplainedDelta}</dd></dl>}
    {a.status==='NO_INCREASE'&&<p>No increase in the invoice total. This does not resolve a disputed charge or establish complete evidence.</p>}
    {a.focusDelta!==null&&a.category&&<p>Signed change for {a.category}: INR {a.focusDelta}</p>}
    {data.currentCharges&&<div><h4>Recorded current charges · {data.currentCharges.invoiceRef}</h4><p>{data.currentCharges.note}</p><p>Recorded subtotal: {data.currentCharges.recordedTotal===null?'Unavailable':'INR '+data.currentCharges.recordedTotal}</p><ul>{data.currentCharges.lines.map(l=><li key={l.id}>{l.label} · INR {l.amount} · {l.id}</li>)}</ul></div>}
    <h4>Verified findings and unresolved evidence</h4>
    <ul>{a.findings.map((f,i)=><li key={i}>{f.changeRef} · {f.state} · {f.causeCode} · INR {f.amount}<p>Evidence: {f.evidenceRefs.join(', ')||'No verified source'}</p></li>)}</ul>
    {a.gaps.length>0&&<ul>{a.gaps.map((g,i)=><li key={i}>{g.changeRef} · {g.category} · INR {g.amount} · {g.outcome}<p>Required sources: {g.requiredSources.join(', ')||'No supported causal source for this category'}</p></li>)}</ul>}
    {a.hypothetical&&<div className="ca-notice"><h4>Hypothetical arithmetic only</h4><p>{a.hypothetical.label}</p><p>Recorded category excluded: INR {a.hypothetical.excludedCurrentAmount}</p><p>Hypothetical total: INR {a.hypothetical.hypotheticalCurrentTotal} · hypothetical change: INR {a.hypothetical.hypotheticalDelta}</p></div>}
    {a.evidence.length>0&&<details><summary>Read source evidence</summary><ul>{a.evidence.map((e,i)=><li key={i}>{e.ref} · {e.type} · {e.displayRef}<p>{e.summary}</p></li>)}</ul></details>}
    <p className="ca-muted">{a.crmReads} domain CRM reads · {a.modelCalls} model calls. No billing adjustment was made.</p>
  </div>;
}
const support:Record<string,string>={REFER_RESOURCE_TEAM:'Refer recorded resource evidence to the resource support team.',REFER_ORDER_SUPPORT:'Refer the order and its evidence to order support.',REFER_TECHNICAL_SUPPORT:'Refer the recorded technical failure to technical support.',NONE:'No support referral is suggested by these records.'};
export function ContextualOrderResult({data}:{data:OrderData}) {
  const o=data.order,d=data.diagnosis;
  const remaining=[...o.tasks],ordered:typeof o.tasks=[],seen=new Set<string>();
  while(remaining.length){const at=remaining.findIndex(t=>t.prerequisites.every(id=>seen.has(id)));if(at<0){ordered.push(...remaining);break;}const [task]=remaining.splice(at,1);ordered.push(task);seen.add(task.id);}
  const taskLabel=(key:string)=>{const t=o.tasks.find(t=>t.taskKey===key);return t?t.taskType.replaceAll('_',' ')+(t.lineKey?' · '+t.lineKey:''):key;};
  return <div className="ca-investigation"><p>{o.orderRef} · version {o.version} · submitted {o.submittedAt}</p>
    {o.status==='COMPLETED'&&<p>This order is completed. Historical fallout is not a current activation blocker.</p>}
    <h4>Fulfilment timeline</h4><ol>{ordered.map(t=><li key={t.id}><strong>{t.taskType.replaceAll('_',' ')} — {t.state}</strong>{t.lineKey&&<> · {t.lineKey}</>}<p>{t.prerequisites.length?'Depends on '+t.prerequisites.map(id=>taskLabel(o.tasks.find(p=>p.id===id)?.taskKey??'Unresolved prerequisite')).join(', '):'No prerequisite recorded'}</p></li>)}</ol>
    {d&&<><h4>Read-only diagnosis · {d.status}</h4><p>{d.executionMode} · order revision {d.orderRevision}</p>
    {d.status==='NO_BLOCKER'&&<p>No recorded root blocker was identified. Pending or running work still follows the displayed dependencies; no completion time is inferred.</p>}
    {d.status==='INCONCLUSIVE'&&<p>The available records do not establish a cause.</p>}
    <ul>{d.findings.map((f,i)=><li key={i}><strong>{taskLabel(f.taskKey)} · {f.reasonCode}</strong> · {f.verified?'Verified':'Unverified'}<p>{f.impact}</p><p>Evidence: {f.evidenceRef}</p>{f.downstreamWaiting.length>0&&<p>Dependent tasks: {f.downstreamWaiting.map(taskLabel).join(', ')}</p>}</li>)}</ul><p>Suggested next step: {support[d.suggestedAction]}</p><p className="ca-muted">{d.crmReads} diagnosis CRM reads · {d.modelCalls} model calls. This suggestion does not send a message or change the order.</p></>}
  </div>;
}
