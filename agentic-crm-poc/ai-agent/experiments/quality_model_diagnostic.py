"""Unscored controlled cold/readiness/warm diagnosis; retained original failures unchanged."""
import hashlib,json,time,uuid
from pathlib import Path
from agent.product_advisor import SYSTEM,ADVISOR_TOOLS,parse_proposal
from agent.ollama_client import OllamaClient
from experiments.quality_model_environment import owned_ollama,api,MODEL
root=Path(__file__).resolve().parents[2];out=root/'integration-tests/evidence';key=str(uuid.uuid4());rows=[]
files=['ai-agent/agent/ollama_client.py','ai-agent/agent/product_advisor.py','ai-agent/experiments/quality_model_diagnostic.py','ai-agent/experiments/quality_model_environment.py']
freeze={'protocol':'AIQ-COLD-DIAG-1','id':key,'createdAt':time.time(),'sources':{f:hashlib.sha256((root/f).read_bytes()).hexdigest() for f in files},'cases':['original M01 raw cold 8s','explicit owned-model load only <=45s','original M01 warm 8s','unload only owned model','cold readiness load <=45s','original M02 warm 8s'],'ownerModelStateChanged':False,'scored':False}
(out/f'aiq-diagnostic-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
with owned_ollama() as (origin,metadata):
 client=OllamaClient(origin,MODEL)
 def call(label,text):
  start=time.monotonic();row={'label':label,'stateBefore':api(origin,'ps')['models'],'status':'STARTED'}
  try:
   reply=client.chat([{'role':'system','content':SYSTEM},{'role':'user','content':json.dumps({'utterance':text,'selectedAccountType':'POSTPAID'})}],ADVISOR_TOOLS,timeout=8)
   row.update(status='RESPONSE',proposal=parse_proposal(reply))
  except Exception as e:row.update(status='FAILED',errorType=type(e).__name__)
  row['durationMs']=round((time.monotonic()-start)*1000,2);row['loadedAfter']=[m['name'] for m in api(origin,'ps')['models']];rows.append(row);print(label,row['status'],row['durationMs'],flush=True)
 first='One postpaid line, 35 GB, basic OTT, gross monthly budget INR600.00.'
 call('RAW_COLD_8S',first)
 for label,body in [('READY_AFTER_RAW',{'model':MODEL,'prompt':'','stream':False}),('OWNED_UNLOAD',{'model':MODEL,'prompt':'','keep_alive':0,'stream':False}),('COLD_PREPARE',{'model':MODEL,'prompt':'','stream':False})]:
  start=time.monotonic()
  try:response=api(origin,'generate',body,timeout=45);row={'label':label,'status':'RESPONSE','metrics':{k:v for k,v in response.items() if k.endswith('_duration') or k in {'done','done_reason'}}}
  except Exception as e:row={'label':label,'status':'FAILED','errorType':type(e).__name__}
  row['durationMs']=round((time.monotonic()-start)*1000,2);rows.append(row);print(label,row['status'],row['durationMs'],flush=True)
  if label=='READY_AFTER_RAW':call('WARM_M01_8S',first)
 call('PREPARED_COLD_M02_8S','One postpaid line, 35 GB, basic OTT, gross first-period budget INR600.00.')
report={**freeze,'metadata':metadata,'trials':rows,'ownedServerCleaned':True,'historicalExactRootCause':'Original captures establish deadline failure only; no original load/queue metrics exist.'}
(out/f'aiq-diagnostic-{key}.json').write_text(json.dumps(report,indent=2)+'\n');print('Report:',str(out/f'aiq-diagnostic-{key}.json'))
