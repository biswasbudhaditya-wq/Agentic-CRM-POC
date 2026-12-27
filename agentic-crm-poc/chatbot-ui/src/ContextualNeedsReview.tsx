import { useState, type FormEvent } from 'react';
import type { AdvisorResult } from './advisorApi';
import type { Needs } from './commercialApi';
import { isRecord } from './crmRecords';

type Line = { source: Record<string,unknown>; data: string; dataHard: boolean; ott: string; ottHard: boolean;
  roaming: boolean; days: string; tripData: string; roamingHard: boolean };
const record=(v:unknown):Record<string,unknown>=>isRecord(v)?v:{};
function initialLine(v: unknown): Line {
  const s=record(v),d=record(s.dataGb),o=record(s.ott),r=record(s.roaming);
  return {source:s,data:typeof d.value==='number'?String(d.value):'',dataHard:d.hard!==false,
    ott:typeof o.value==='string'?o.value:'ANY',ottHard:o.hard!==false,roaming:r.required===true,
    days:typeof r.days==='number'?String(r.days):'',tripData:typeof r.dataGb==='number'?String(r.dataGb):'',roamingHard:r.hard!==false};
}
export function ContextualNeedsReview({value,disabled,onConfirm}:{value:AdvisorResult;disabled:boolean;onConfirm:(needs:Omit<Needs,'version'>)=>void}) {
  const captured=value.needs,b=record(captured.budget);
  const [budget,setBudget]=useState(typeof b.amount==='string'?b.amount:'');
  const [basis,setBasis]=useState(typeof b.basis==='string'?b.basis:'');
  const [hard,setHard]=useState(b.hard!==false);
  const [type,setType]=useState(typeof captured.connectionType==='string'?captured.connectionType:'UNKNOWN');
  const [shared,setShared]=useState(captured.allowSharedData===true);
  const [quota,setQuota]=useState(captured.guaranteedLineQuotaRequired===true);
  const [lines,setLines]=useState<Line[]>(Array.isArray(captured.lines)&&captured.lines.length?captured.lines.map(initialLine):[initialLine({})]);
  const [review,setReview]=useState(false),[error,setError]=useState('');
  function edit(change:()=>void){change();setReview(false);}
  function line(at:number,key:keyof Line,v:string|boolean){edit(()=>setLines(old=>old.map((l,i)=>i===at?{...l,[key]:v}:l)));}
  function submit(e:FormEvent){
    e.preventDefault();setError('');
    if(!review||!/^\d+(?:\.\d{1,2})?$/.test(budget)||!['RECURRING','FIRST_PERIOD'].includes(basis)||!['PREPAID','POSTPAID'].includes(type)||shared&&quota||lines.some(l=>!/^\d+(?:\.0{1,2})?$/.test(l.data)||Number(l.data)>1000||l.roaming&&(!/^\d+$/.test(l.days)||+l.days<1||+l.days>365||!/^\d+$/.test(l.tripData)||+l.tripData<1||+l.tripData>1000))){setError('Confirm the gross budget, period, type and whole data GB for every line. Shared pools and guaranteed independent quotas cannot both apply. Roaming needs days and GB.');return;}
    onConfirm({connectionType:type as Needs['connectionType'],budget:{amount:Number(budget).toFixed(2),basis:basis as 'RECURRING'|'FIRST_PERIOD',hard},allowSharedData:shared,guaranteedLineQuotaRequired:quota,
      lines:lines.map((l,i)=>{const source={...l.source};delete source.ott;delete source.roaming;return {...source,lineKey:typeof source.lineKey==='string'?source.lineKey:`L${i+1}`,dataGb:{value:Number(l.data),hard:l.dataHard},...(l.ott==='ANY'?{}:{ott:{value:l.ott as 'NONE'|'BASIC'|'PREMIUM',hard:l.ottHard}}),...(l.roaming?{roaming:{required:true,zone:'DEMO_A' as const,days:+l.days,dataGb:+l.tripData,hard:l.roamingHard}}:{})};})});
  }
  const form=<form className="ca-needs" onSubmit={submit}><fieldset disabled={disabled}><legend>Complete needs review · version {value.version}</legend>
    <p>{value.question??'Review all needs before matching again.'} Exact data quotas, specific OTT brands/counts and non-demo roaming are outside this match contract; do not confirm different needs to satisfy them.</p>
    <div className="ca-needs-grid"><label>Connection type<select value={type} onChange={e=>edit(()=>setType(e.target.value))}><option value="UNKNOWN">Choose type</option><option>POSTPAID</option><option>PREPAID</option></select></label>
    <label>Gross budget INR<input inputMode="decimal" required value={budget} onChange={e=>edit(()=>setBudget(e.target.value))}/></label>
    <label>Budget period<select required value={basis} onChange={e=>edit(()=>setBasis(e.target.value))}><option value="">Choose period</option><option value="RECURRING">Recurring month / prepaid 30 days</option><option value="FIRST_PERIOD">First period including fees</option></select></label>
    <label>Number of lines<select value={lines.length} onChange={e=>edit(()=>setLines(old=>Array.from({length:+e.target.value},(_,i)=>old[i]??initialLine({}))))}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></label></div>
    <label><input type="checkbox" checked={hard} onChange={e=>edit(()=>setHard(e.target.checked))}/> Mandatory budget ceiling (otherwise a preference; deviations will be shown)</label>
    {lines.map((l,i)=><fieldset key={i}><legend>Line {i+1}</legend><div className="ca-needs-grid"><label>Minimum data GB<input inputMode="decimal" required value={l.data} onChange={e=>line(i,'data',e.target.value)}/></label>
    <label>OTT need<select value={l.ott} onChange={e=>line(i,'ott',e.target.value)}><option value="ANY">No requirement</option><option value="NONE">Exclude OTT</option><option value="BASIC">At least Basic</option><option value="PREMIUM">Premium</option></select></label></div>
    <label><input type="checkbox" checked={l.dataHard} onChange={e=>line(i,'dataHard',e.target.checked)}/> Mandatory data minimum</label>
    <label><input type="checkbox" checked={l.ottHard} onChange={e=>line(i,'ottHard',e.target.checked)}/> Mandatory OTT requirement when specified</label>
    <label><input type="checkbox" checked={l.roaming} onChange={e=>line(i,'roaming',e.target.checked)}/> Require demo zone A roaming</label>
    {l.roaming&&<><div className="ca-needs-grid"><label>Roaming days<input required value={l.days} onChange={e=>line(i,'days',e.target.value)}/></label><label>Roaming data GB<input required value={l.tripData} onChange={e=>line(i,'tripData',e.target.value)}/></label></div><label><input type="checkbox" checked={l.roamingHard} onChange={e=>line(i,'roamingHard',e.target.checked)}/> Mandatory roaming</label></>}
    {l.source.voice!==undefined&&<p>Additional retained voice need: {JSON.stringify(l.source.voice)}</p>}{l.source.budget!==undefined&&<p>Retained line budget: {JSON.stringify(l.source.budget)}</p>}</fieldset>)}
    <label><input type="checkbox" checked={shared} onChange={e=>edit(()=>setShared(e.target.checked))}/> Accept shared family data pool</label>
    <label><input type="checkbox" checked={quota} onChange={e=>edit(()=>setQuota(e.target.checked))}/> Require independent line quotas</label>
    <label className="ca-review-approval"><input type="checkbox" required checked={review} onChange={e=>setReview(e.target.checked)}/> I confirm this complete needs version: the INR amount includes tax, data values mean at least the shown GB, and all mandatory and optional needs are accurate.</label>
    {error&&<p role="alert">{error}</p>}<button type="submit" className="p3-primary" disabled={!review}>Confirm needs and find plans</button>
  </fieldset></form>;
  return ['RECOMMENDED','NO_MATCH','PARTIAL'].includes(value.status)?<details className="ca-revise"><summary>Review or change complete needs</summary>{form}</details>:form;
}
