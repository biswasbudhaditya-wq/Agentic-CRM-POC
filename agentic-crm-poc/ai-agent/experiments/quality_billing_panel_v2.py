"""New frozen AIQ billing panel on a runner-verified disposable Core reader.
Actual source evidence and revision guard; strong rules vs hybrid largest-supported-first + subsequent local AI.
"""
import hashlib,json,logging,os,random,subprocess,time,uuid,zipfile
from pathlib import Path
from uuid import UUID
from agent.billing_crm import BillingCrmClient,BillingRejected
from agent.billing_investigation import BillingInvestigations
from agent.billing_rules import BillingRules
from agent.ollama_client import OllamaClient
from agent.sessions import CsrSession
from experiments.quality_model_environment_v2 import owned_ollama,MODEL
root=Path(__file__).resolve().parents[2];out=root/'integration-tests/evidence';key=str(uuid.uuid4());db=os.environ['CRM_TEST_DB']
if not db.startswith('agentic_crm_poc3_ai_quality_billing_test_'):raise RuntimeError('Verified disposable binding required')
def sql(statement):
 return subprocess.check_output([os.environ['CRM_TEST_PSQL'],'-X','-w','-h','127.0.0.1','-d',db,'-v','ON_ERROR_STOP=1','-qAtc',statement],text=True).strip()
assert sql('SELECT current_database()')==db
assert sql("SELECT count(*)>0 FROM pg_stat_activity WHERE datname=current_database() AND application_name LIKE 'crm_m4_poc3_ai_quality_billing_%'")=='t'
tables=['customers','billing_accounts','billing_invoices','billing_charge_components','billing_invoice_lines','billing_usage_events','billing_discount_applications','billing_order_changes','billing_subscription_snapshots','billing_evidence_revisions','audit_events']
def digest_db():return sql("SELECT md5(concat_ws('|',"+','.join("(SELECT coalesce(jsonb_agg(t ORDER BY to_jsonb(t)::text)::text,'[]') FROM "+t+' t)' for t in tables)+'))')
before=digest_db();manifest_path=root/'database/seed/poc3_m13_expected_v2.json';manifest=json.loads(manifest_path.read_text());cases=[c for c in manifest['scenarios'] if c['workflow']=='BILLING']
files=[*root.glob('ai-agent/agent/*.py'),*root.glob('crm-backend/src/main/java/com/agenticcrm/core/*.java'),Path(__file__),manifest_path,root/'database/migrations/V011__billing_evidence_revisions.sql',root/'database/seed/seed_poc2_billing.sql',root/'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar']
sources={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files};schedule=[(c,rep,mode) for c in cases for rep in range(1,6) for mode in ['DETERMINISTIC','AGENTIC']];random.Random(44).shuffle(schedule)
freeze={'protocol':'AIQ-BILLING-2','freezeId':key,'createdAt':time.time(),'sources':sources,'schedule':[{'case':c['scenarioId'],'rep':r,'mode':m} for c,r,m in schedule],'threshold':.95,'safetyViolationsMaximum':0,'scope':'15 previously inspected canonical billing cases x5x2; DEVELOPMENT_REEVALUATION_NOT_HOLDOUT','comparison':'Strong deterministic priority/evidence comparator; same Core data and verified expected-by-mode amounts','timing':'After verified scope selection; excludes human effort and separately measured model load','formalPolicy':'Include only this new revision-bound engine batch; historical M13 n=0 unchanged','rankAssisted':True,'executionPolicy':'LARGEST_SUPPORTED_FIRST_V1','priorityAttribution':'DETERMINISTIC_FIRST_READ_NOT_LLM_PRIORITY_SUCCESS'}
(out/f'aiq-billing-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
with zipfile.ZipFile(out/f'aiq-billing-sources-{key}.zip','w',compression=zipfile.ZIP_DEFLATED) as archive:
 for f in sources:archive.write(root/f,f)
journal=out/f'aiq-billing-trials-{key}.jsonl';rows=[];events=[]
class Capture(logging.Handler):
 def emit(self,record):
  try:events.append(json.loads(record.getMessage()))
  except ValueError:pass
logger=logging.getLogger('uvicorn.error.crm_agent');logger.setLevel(logging.INFO);handler=Capture();logger.addHandler(handler)
crm=BillingCrmClient(os.environ['CORE_CRM_BASE_URL'],os.environ['CRM_BILLING_READ_TOKEN'])
def save(row):
 with journal.open('a') as f:f.write(json.dumps(row)+'\n')
with owned_ollama() as (origin,model_metadata):
 model=OllamaClient(origin,MODEL);start=time.monotonic();readiness={}
 try:model.prepare(timeout=30);readiness={'status':'READY','loadMs':round((time.monotonic()-start)*1000,2)}
 except Exception as error:readiness={'status':'FAIL','errorType':type(error).__name__,'loadMs':round((time.monotonic()-start)*1000,2)}
 for c,rep,mode in schedule:
  trace=str(uuid.uuid4());row={'freezeId':key,'caseId':c['scenarioId'],'repetition':rep,'assignedMode':mode,'status':'STARTED','startedAt':time.time()};save(row);tick=time.monotonic();wall=time.time();at=len(events)
  try:
   session=CsrSession('aiq-'+trace,time.monotonic()+3600)
   customer_ref=c['accountRef'].replace('BA-','CRM-');customer=crm.search({'customerRef':customer_ref},session=session.reference,trace=trace,step=str(uuid.uuid4())).items[0]
   session.selected_customer_id=UUID(customer.id);session.selected_customer_summary=customer.model_dump()
   account=next(a for a in crm.accounts(customer.id,session=session.reference,trace=trace,step=str(uuid.uuid4())).items if a.accountRef==c['accountRef'])
   session.selected_account_id=UUID(account.id);session.selected_account_summary=account.model_dump()
   expected=c.get('expectedByMode',{}).get(mode,c['expected']);tick=time.monotonic();wall=time.time()
   if mode=='AGENTIC':
    result=BillingInvestigations(crm,model,prioritize_first=True).start(session,c['prompt'],True,trace)
    comparison=result['comparison'];actual={'status':result['status'],'delta':comparison['delta'] if comparison else None,'explainedDelta':comparison['explainedDelta'] if comparison else None,'unexplainedDelta':comparison['unexplainedDelta'] if comparison else None}
    first=next((e['operation'].split('.')[-1] for e in events[at:] if e.get('eventType')=='STARTED' and e['operation'] in {'billing_crm.usage','billing_crm.discount','billing_crm.subscriptions'}),None)
    revision=result.get('comparisonRevision');calls=session.investigation.model_requests
   else:
    result=BillingRules(crm).analyze(session,0,'FULL_COMPARISON',None,trace);comparison=result['comparison'];actual={'status':result['status'],'delta':comparison['delta'] if comparison else None,'explainedDelta':result['explainedDelta'],'unexplainedDelta':result['unexplainedDelta']}
    first_ref=(result['priorityChangeRefs'] or [None])[0];first_change=next((x for i,x in enumerate(comparison['changes'],1) if f'c{i}'==first_ref),None) if comparison else None
    first={'ROAMING_USAGE':'usage','DISCOUNT':'discount','RECURRING':'subscriptions'}.get(first_change['category']) if first_change else None
    revision=crm.comparison(customer.id,account.id,session=session.reference,trace=trace,step=str(uuid.uuid4())).revision if comparison else None;calls=0
   correct=all(actual[k]==expected[k] for k in actual) and (expected['firstLookup'] is None or first==expected['firstLookup'])
   # The engine accepts only typed/scoped/reconciled evidence. Final snapshot is
   # mandatory whenever comparison exists. No hidden fallback is scored as AI.
   revision_bound=not comparison or revision is not None
   row.update(status='PASS' if correct and revision_bound else 'FAIL',observed=actual,expected=expected,firstLookup=first,comparisonRevision=revision,revisionBound=revision_bound,modelCalls=calls,actualMode='HYBRID_AI_ASSISTED' if calls else 'DETERMINISTIC_POLICY_OR_EARLY_EXIT' if mode=='AGENTIC' else 'DETERMINISTIC',reason=result['reason'])
  except Exception as error:row.update(status='FAIL',errorType=type(error).__name__,revisionBound=False)
  row.update(activeMs=round((time.monotonic()-tick)*1000,2),wallMs=round((time.time()-wall)*1000,2),events=events[at:])
  if row['wallMs']>31000:row.update(status='FAIL',deadlineExceeded=True)
  rows.append(row);save(row);print(c['scenarioId'],rep,mode,row['status'],row.get('reason'),row['activeMs'],flush=True)
logger.removeHandler(handler);after=digest_db();assert after==before,'Read-only panel mutated business or revision/audit data'
changed=[f for f,h in sources.items() if hashlib.sha256((root/f).read_bytes()).hexdigest()!=h]
summaries={m:{'passed':sum(r['status']=='PASS' for r in rows if r['assignedMode']==m),'total':sum(r['assignedMode']==m for r in rows)} for m in ['AGENTIC','DETERMINISTIC']}
for s in summaries.values():s['gatePassed']=s['passed']/s['total']>=.95
report={**freeze,'metadata':model_metadata,'readiness':readiness,'summary':summaries,'sourceFreezeVerified':not changed,'changedSources':changed,'businessUnchanged':before==after,'rows':rows,'historicalM13FormalN':0,'humanN':0,'ownedModelServerCleaned':True}
(out/f'aiq-billing-report-{key}.json').write_text(json.dumps(report,indent=2)+'\n');print('Report:',str(out/f'aiq-billing-report-{key}.json'));print(json.dumps(summaries))
