"""AIQ-COLD-DIAG-2: identical-context readiness versus raw cold inference, unscored."""
import hashlib,json,time,uuid
from pathlib import Path
from agent.product_advisor import SYSTEM,ADVISOR_TOOLS,parse_proposal
from agent.ollama_client import OllamaClient,CHAT_OPTIONS
from experiments.quality_model_environment import owned_ollama,api,MODEL
root=Path(__file__).resolve().parents[2];out=root/'integration-tests/evidence';key=str(uuid.uuid4());rows=[]
files=['ai-agent/agent/ollama_client.py','ai-agent/agent/product_advisor.py','ai-agent/experiments/quality_model_diagnostic_v2.py','ai-agent/experiments/quality_model_environment.py']
freeze={'protocol':'AIQ-COLD-DIAG-2','id':key,'createdAt':time.time(),'sources':{f:hashlib.sha256((root/f).read_bytes()).hexdigest() for f in files},'plan':['raw cold chat <=8s','owned explicit load with identical context 8192 <=45s','warm chat <=8s','diagnostic chat <=45s with load/prefill/generation metrics','post-diagnostic warm chat <=8s'],'ownerModelStateChanged':False,'scored':False,'options':CHAT_OPTIONS}
(out/f'aiq-diagnostic-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
with owned_ollama() as (origin,metadata):
 client=OllamaClient(origin,MODEL)
 text='One postpaid line, 35 GB, basic OTT, gross monthly budget INR600.00.'
 messages=[{'role':'system','content':SYSTEM},{'role':'user','content':json.dumps({'utterance':text,'selectedAccountType':'POSTPAID'})}]
 payload={'model':MODEL,'messages':messages,'tools':ADVISOR_TOOLS,'stream':False,'think':False,'options':CHAT_OPTIONS}
 def call(label,path,body,timeout):
  row={'label':label,'status':'STARTED','stateBefore':api(origin,'ps')['models']};start=time.monotonic()
  try:
   response=api(origin,path,body,timeout=timeout);row.update(status='RESPONSE',metrics={k:v for k,v in response.items() if k.endswith('_duration') or k.endswith('_count') or k in {'done','done_reason'}})
   if 'message' in response:row['proposal']=parse_proposal(response['message'])
  except Exception as error:row.update(status='FAILED',errorType=type(error).__name__)
  row['durationMs']=round((time.monotonic()-start)*1000,2);rows.append(row);print(label,row['status'],row['durationMs'],row.get('metrics'),flush=True)
 call('RAW_COLD_8S','chat',payload,8)
 call('IDENTICAL_CONTEXT_PREPARE','generate',{'model':MODEL,'prompt':'','stream':False,'options':CHAT_OPTIONS},45)
 call('WARM_8S','chat',payload,8)
 call('LONG_DIAGNOSTIC_ONLY_45S','chat',payload,45)
 call('WARM_AFTER_DIAGNOSTIC_8S','chat',payload,8)
report={**freeze,'metadata':metadata,'trials':rows,'ownedServerCleaned':True};(out/f'aiq-diagnostic-{key}.json').write_text(json.dumps(report,indent=2)+'\n');print('Report:',str(out/f'aiq-diagnostic-{key}.json'))
