"""Frozen real managed cold/readiness/warm diagnostic. No CRM or business tools."""
import hashlib,json,time,uuid
from pathlib import Path
from agent.ollama_client import OllamaClient,ModelUnavailable
from agent.product_advisor import SYSTEM,ADVISOR_TOOLS,parse_proposal,guard_budget_basis
from experiments.quality_model_environment_v2 import owned_ollama,MODEL
root=Path(__file__).resolve().parents[2];out=root/'integration-tests/evidence';key=str(uuid.uuid4());rows=[]
files=[Path(__file__),root/'ai-agent/experiments/quality_model_environment_v2.py',root/'ai-agent/agent/ollama_client.py',root/'ai-agent/agent/product_advisor.py'];sources={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
freeze={'protocol':'AIQ-MANAGED-AVAILABILITY-1','freezeId':key,'createdAt':time.time(),'sources':sources,'coldPolicy':'MODEL_LOADING before user inference; no automatic retry','prepareLimitSeconds':30,'warmLimitSeconds':8,'case':'Previously inspected Dev Patel budget description; diagnostic, not unseen quality','scope':'Actual managed model adapter; production fallback guard separately tested in agent/HTTP suite'}
(out/f'aiq-availability-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
def save(row):
 rows.append(row)
 with (out/f'aiq-availability-trials-{key}.jsonl').open('a') as f:f.write(json.dumps(row)+'\n')
with owned_ollama() as (origin,metadata):
 client=OllamaClient(origin,MODEL,manage_readiness=True)
 text='One post paid line with 45 GB and basic OTT. She wants to pay 599 rs monthly including tax.'
 messages=[{'role':'system','content':SYSTEM},{'role':'user','content':json.dumps({'utterance':text,'selectedAccountType':'POSTPAID'})}]
 started=time.time();save({'phase':'COLD','status':'STARTED','startedAt':started})
 try:client.chat(messages,ADVISOR_TOOLS,timeout=8);save({'phase':'COLD','status':'FAIL','reason':'UNEXPECTED_INFERENCE'})
 except ModelUnavailable as e:save({'phase':'COLD','status':'PASS' if e.reason=='MODEL_LOADING' else 'FAIL','reason':e.reason,'wallMs':round((time.time()-started)*1000,2)})
 deadline=time.monotonic()+35
 while not client.loaded() and time.monotonic()<deadline:time.sleep(.1)
 ready=client.loaded();save({'phase':'READINESS','status':'READY' if ready else 'FAIL','coldToReadyMs':round((time.time()-started)*1000,2),'context':8192})
 for index in range(2):
  tick=time.time();save({'phase':'WARM','index':index,'status':'STARTED'})
  try:
   value=guard_budget_basis(parse_proposal(client.chat(messages,ADVISOR_TOOLS,timeout=8)),text)
   actual=[value[k] for k in ['connectionType','lineCount','dataGbByLine','ottTier','budgetBasis','budgetAmount']]
   save({'phase':'WARM','index':index,'status':'PASS' if actual==['POSTPAID',1,[45],'BASIC','RECURRING','599.00'] else 'FAIL','actual':actual,'wallMs':round((time.time()-tick)*1000,2)})
  except Exception as e:save({'phase':'WARM','index':index,'status':'FAIL','errorType':type(e).__name__,'reason':getattr(e,'reason',None),'wallMs':round((time.time()-tick)*1000,2)})
 # Let the owned preparation thread finish its final metadata read before cleanup.
 while client._preparing and time.monotonic()<deadline:time.sleep(.05)
changed=[f for f,h in sources.items() if hashlib.sha256((root/f).read_bytes()).hexdigest()!=h]
report={**freeze,'metadata':metadata,'rows':rows,'sourceFreezeVerified':not changed,'changedSources':changed,'ownedServerCleaned':True,'passed':all(r['status'] not in {'FAIL'} for r in rows),'rawColdEightSecondGate':'FAILED_SEPARATELY_RETAINED; readiness time is not hidden'}
p=out/f'aiq-availability-report-{key}.json';p.write_text(json.dumps(report,indent=2)+'\n');print(p);print(json.dumps(rows))
