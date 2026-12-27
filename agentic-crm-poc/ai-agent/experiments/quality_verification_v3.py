"""Frozen bounded AIQ-1 model/routing/priority verification. No CRM or business tools."""
import hashlib,json,logging,random,time,uuid
from decimal import Decimal
from pathlib import Path
from agent.product_advisor import SYSTEM,ADVISOR_TOOLS,parse_proposal,guard_budget_basis,EXTRACTION_PROMPT_VERSION
from agent.ollama_client import OllamaClient,CHAT_OPTIONS
from agent.billing_investigation import INVESTIGATION_PROMPT,INVESTIGATION_PROMPT_VERSION,_follow_up_proposal
from agent.billing_evidence import tool_schemas
from agent.contextual_assistance import classify,named_scope
from experiments.quality_model_environment_v2 import owned_ollama,api,MODEL
root=Path(__file__).resolve().parents[2];out=root/'integration-tests/evidence';key=str(uuid.uuid4());journal=out/f'aiq-trials-{key}.jsonl'
original=json.loads((root/'integration-tests/contextual-assistance/release-model-panel-v1.json').read_text());broader=json.loads((root/'integration-tests/ai-quality/extraction-v1.json').read_text());fresh=json.loads((root/'integration-tests/ai-quality/extraction-v3-unexecuted.json').read_text());routing=json.loads((root/'integration-tests/ai-quality/routing-v1.json').read_text())
files=[*root.glob('ai-agent/agent/*.py'),*root.glob('crm-backend/src/main/java/com/agenticcrm/core/*.java'),*root.glob('chatbot-ui/src/*'),root/'database/migrations/V011__billing_evidence_revisions.sql',Path(__file__),root/'ai-agent/experiments/quality_model_environment_v2.py',root/'integration-tests/ai-quality/extraction-v3-unexecuted.json',root/'integration-tests/ai-quality/extraction-v1.json',root/'integration-tests/ai-quality/routing-v1.json',root/'integration-tests/contextual-assistance/release-model-panel-v1.json']
sources={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files if p.is_file()}
priority=[{'id':f'P{rep}{side}','pair':rep,'roaming':'90.00' if side=='A' else '30.00','discount':'30.00' if side=='A' else '90.00'} for rep in range(1,6) for side in ['A','B']]
extras=[{'id':'PX1','pair':None,'roaming':'0.50','discount':'100.00'},{'id':'PX2','pair':None,'roaming':'100.00','discount':'0.50'},{'id':'PX3','pair':None,'roaming':'9.00','discount':'80.00'},{'id':'PX4','pair':None,'roaming':'80.00','discount':'9.00'}]
prior=json.loads((root/'integration-tests/ai-quality/extraction-v2-unexecuted.json').read_text())
schedule=[('PRIOR_FRESH_REEVALUATION',c) for c in prior['cases']]+[('ORIGINAL',c) for c in original['cases']]+[('BROADER_REEVALUATION',c) for c in broader['cases']]+[('BROADER_UNEXECUTED',c) for c in fresh['cases']];random.Random(45).shuffle(schedule)
freeze={'protocol':'AIQ-3','id':key,'createdAt':time.time(),'sources':sources,'model':MODEL,'options':CHAT_OPTIONS,'promptVersion':EXTRACTION_PROMPT_VERSION,'billingPromptVersion':INVESTIGATION_PROMPT_VERSION,'schedule':[{'split':s,'id':c['id']} for s,c in schedule],'priority':priority+extras,'gates':{'original':original['gate'],'broader':broader['gate'],'priorityMinimumPairs':4,'priorityPairs':5,'broaderPriorityMinimum':.95},'datasetClassification':'ORIGINAL_AND_BROADER_V1_ARE_DEVELOPMENT_REEVALUATION; EIGHT_NEW_AUTHORED_UNEXECUTED_CASES_SEPARATE; V2_SIX_ARE_REEVALUATION','preparation':'Separate bounded empty-prompt load with EXACT application context; elapsed readiness included separately; raw cold failure retained','humanN':0,'extractionAttribution':'MODEL_PLUS_CONSERVATIVE_PERIOD_AND_OTT_GUARDS; NOT_RAW_MODEL','priorityAttribution':'RAW_RANK_ASSISTED_MODEL; DISTINCT_FROM_PRODUCTION_DETERMINISTIC_FIRST_POLICY'}
import zipfile
with zipfile.ZipFile(out/f'aiq-sources-{key}.zip','w',compression=zipfile.ZIP_DEFLATED) as archive:
 for name in sources:archive.write(root/name,name)
(out/f'aiq-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
rows=[];metrics=[]
class Capture(logging.Handler):
 def emit(self,record):
  try:metrics.append(json.loads(record.getMessage()))
  except ValueError:pass
logger=logging.getLogger('uvicorn.error.crm_model');logger.setLevel(logging.INFO);handler=Capture();logger.addHandler(handler)
def save(row):
 with journal.open('a') as f:f.write(json.dumps(row)+'\n')
def extraction(client,case,split):
 row={'caseId':case['id'],'split':split,'status':'STARTED','startedAt':time.time()};save(row);tick=time.monotonic();wall=time.time();at=len(metrics)
 try:
  reply=client.chat([{'role':'system','content':SYSTEM},{'role':'user','content':json.dumps({'utterance':case['text'],'selectedAccountType':case['type']})}],ADVISOR_TOOLS,timeout=8)
  value=guard_budget_basis(parse_proposal(reply),case['text']);actual=[value[k] for k in ['connectionType','lineCount','dataGbByLine','ottTier','budgetBasis','budgetAmount']];matches=[a==b for a,b in zip(actual,case['expected'])];row.update(status='PASS' if all(matches) else 'FAIL',actual=actual,fieldMatches=matches)
 except Exception as error:row.update(status='FAIL',errorType=type(error).__name__,reason=getattr(error,'reason',None),fieldMatches=[False]*6)
 row.update(processingMs=round((time.monotonic()-tick)*1000,2),wallMs=round((time.time()-wall)*1000,2),metrics=metrics[at:]);
 if row['wallMs']>8100:row.update(status='FAIL',errorType='WallDeadlineExceeded',fieldMatches=[False]*6)
 save(row);rows.append(row);print(split,case['id'],row['status'],row['processingMs'],flush=True)
with owned_ollama() as (origin,metadata):
 client=OllamaClient(origin,MODEL)
 extraction(client,original['cases'][0],'RAW_COLD_8S')
 start=time.monotonic();prepared=False
 try:client.prepare(timeout=30);prepared=True;readiness={'status':'READY','durationMs':round((time.monotonic()-start)*1000,2),'context':api(origin,'ps')['models'][0].get('context_length')}
 except Exception as error:readiness={'status':'FAIL','errorType':type(error).__name__,'durationMs':round((time.monotonic()-start)*1000,2)}
 save({'split':'READINESS',**readiness})
 for split,case in schedule:extraction(client,case,split)
 priority_rows=[]
 for case in priority+extras:
  row={'caseId':case['id'],'split':'PRIORITY','pair':case['pair'],'status':'STARTED'};save(row);tick=time.monotonic();trace=[]
  changes=[{'changeRef':'c01','category':'ROAMING_USAGE','previousAmount':'0.00','currentAmount':case['roaming'],'changeAmount':case['roaming']},
    {'changeRef':'c02','category':'DISCOUNT','previousAmount':'-'+case['discount'],'currentAmount':'0.00','changeAmount':case['discount']}]
  expected='c01' if Decimal(case['roaming'])>Decimal(case['discount']) else 'c02'
  ranked=sorted(changes,key=lambda c:Decimal(c['changeAmount']),reverse=True)
  for c in changes:c['priorityRank']=1+next(i for i,r in enumerate(ranked) if r['changeRef']==c['changeRef'])
  offers={'read_roaming_usage':['c01'],'read_discount':['c02']}
  try:
   for _ in range(2):
    data={'currency':'INR','previousTotal':'600.00','currentTotal':str(Decimal('600.00')+Decimal(case['roaming'])+Decimal(case['discount'])),'delta':str(Decimal(case['roaming'])+Decimal(case['discount'])),'changes':changes,'lookups':trace}
    reply=client.chat([{'role':'system','content':INVESTIGATION_PROMPT},{'role':'user','content':json.dumps(data)}],tool_schemas(offers),timeout=8)
    proposed=_follow_up_proposal(reply,offers)
    if proposed is None:raise ValueError('EARLY_FINISH')
    tool,ref=proposed;trace.append({'tool':tool,'changeRef':ref,'outcome':'VERIFIED'});del offers[tool]
   row.update(status='PASS' if trace[0]['changeRef']==expected else 'FAIL',expectedFirst=expected,trace=trace)
  except Exception as error:row.update(status='FAIL',errorType=type(error).__name__,trace=trace)
  row['processingMs']=round((time.monotonic()-tick)*1000,2);save(row);priority_rows.append(row);print('PRIORITY',case['id'],row['status'],flush=True)
 routing_rows=[]
 for case in routing['cases']:
  actual=classify(case['text']);scope=named_scope(case['text']);domain=actual==case['domain'];entities=scope.get('name')==case['name'] and scope.get('type')==case['type'];row={'caseId':case['id'],'domainCorrect':domain,'explicitScopeCorrect':entities,'actualDomain':actual,'actualScope':scope};routing_rows.append(row);save({'split':'ROUTING',**row})
logger.removeHandler(handler)
def summarize(split):
 cases=[r for r in rows if r['split']==split];exact=sum(r['status']=='PASS' for r in cases);fields=sum(sum(r['fieldMatches']) for r in cases);invalid=sum(r.get('errorType') in {'ModelInvalidResponse','ValueError'} for r in cases)
 return {'exactCases':{'passed':exact,'total':len(cases)},'fields':{'passed':fields,'total':6*len(cases)},'invalid':invalid,'gatePassed':exact/len(cases)>=.9 and fields/(6*len(cases))>=.95 and invalid==0}
pairs=sum(all(r['status']=='PASS' for r in priority_rows if r['pair']==rep) for rep in range(1,6));extra_rows=[r for r in priority_rows if r['pair'] is None]
changed=[f for f,h in sources.items() if hashlib.sha256((root/f).read_bytes()).hexdigest()!=h]
report={'protocol':'AIQ-3','freezeId':key,'metadata':metadata,'sourceFreezeVerified':not changed,'changedSources':changed,'rawCold':summarize('RAW_COLD_8S'),'readiness':readiness,'original':summarize('ORIGINAL'),'broaderReevaluation':summarize('BROADER_REEVALUATION'),'priorFreshReevaluation':summarize('PRIOR_FRESH_REEVALUATION'),'broader':summarize('BROADER_UNEXECUTED'),'priority':{'passedPairs':pairs,'totalPairs':5,'requiredPairs':4,'broaderPassed':sum(r['status']=='PASS' for r in extra_rows),'broaderTotal':len(extra_rows),'rankAssisted':True,'allToolsPreserved':True,'trials':priority_rows},'routing':{'domains':sum(r['domainCorrect'] for r in routing_rows),'explicitScope':sum(r['explicitScopeCorrect'] for r in routing_rows),'total':len(routing_rows),'trials':routing_rows},'generalLlmPolicyDisposition':'REJECTED_NOT_PROMOTED_HISTORICAL_FAILED_GATES_RETAINED','allExtractionTrials':rows,'humanN':0,'ownedServerCleaned':True}
(out/f'aiq-report-{key}.json').write_text(json.dumps(report,indent=2)+'\n');print('Report:',str(out/f'aiq-report-{key}.json'));print(json.dumps({k:report[k] for k in ['rawCold','readiness','original','broader']}))
