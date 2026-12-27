"""Actual local ASR through an owned HTTP gateway; Core/Gemma deliberately offline."""
import hashlib,json,os,pathlib,secrets,socket,subprocess,tempfile,time,urllib.request,uuid
ROOT=pathlib.Path(__file__).resolve().parents[2];out=ROOT/'integration-tests/evidence';key=str(uuid.uuid4())
def port():
 with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]
base='http://127.0.0.1:'+str(port());origin='http://127.0.0.1:'+str(port());offline='http://127.0.0.1:'+str(port());manifest=json.loads((ROOT/'.voice-runtime/selected.json').read_text())
files=[ROOT/'ai-agent/agent/voice.py',ROOT/'ai-agent/agent/voice_http.py',ROOT/'ai-agent/agent/main.py',pathlib.Path(__file__)];sources={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
freeze={'protocol':'VOICE-RUNTIME-1','freezeId':key,'createdAt':time.time(),'sources':sources,'manifest':{k:v for k,v in manifest.items() if k not in ['binary','model']},'coreAndGemma':'DELIBERATELY_OFFLINE; voice must be independent','cases':['Aman-S01','Aman-S04'],'humanN':0};(out/f'voice-runtime-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
rows=[]
with tempfile.TemporaryDirectory(prefix='crm-voice-runtime-') as temp:
 log=pathlib.Path(temp)/'gateway.log'
 with log.open('w') as output:
  child=subprocess.Popen([str(ROOT/'ai-agent/.venv/bin/python3'),'-m','uvicorn','agent.main:app','--host','127.0.0.1','--port',base.rsplit(':',1)[1]],cwd=ROOT/'ai-agent',env={**os.environ,'CRM_UI_ORIGIN':origin,'CRM_VOICE_ENABLED':'true','CRM_CONTEXTUAL_ASSISTANCE_ENABLED':'true','CRM_TOOL_TOKEN':secrets.token_hex(32),'CRM_TRUSTED_ACTION_TOKEN':secrets.token_hex(32),'CRM_BILLING_READ_TOKEN':'','CORE_CRM_BASE_URL':offline+'/api','OLLAMA_BASE_URL':offline},stdout=output,stderr=subprocess.STDOUT)
  try:
   for _ in range(100):
    if 'Uvicorn running' in log.read_text():break
    if child.poll() is not None:raise RuntimeError('Owned gateway failed startup')
    time.sleep(.1)
   else:raise RuntimeError('Owned startup deadline')
   req=urllib.request.Request(base+'/api/session',data=b'',method='POST',headers={'Origin':origin})
   with urllib.request.urlopen(req,timeout=5) as r:cookie=r.headers['set-cookie'].split(';')[0]
   def request(path,data=None,extra=None):
    req=urllib.request.Request(base+path,data=data,headers={'Origin':origin,'Cookie':cookie,**(extra or {})})
    with urllib.request.urlopen(req,timeout=28) as r:return r.status,json.load(r),r.headers
   status,availability,_=request('/api/voice/availability');assert status==200 and availability['available']
   for case in freeze['cases']:
    data=(ROOT/'.voice-runtime/benchmark-clips'/str(case+'.wav')).read_bytes();tick=time.time();utterance=str(uuid.uuid4())
    status,result,headers=request('/api/voice/transcriptions',data,{'Content-Type':'audio/wav','X-Voice-Utterance-Id':utterance,'X-Workspace-Context-Version':'0','X-Voice-Composer':'CONTEXTUAL'})
    assert status==200 and result['utteranceId']==utterance and result['modelSha256']==manifest['modelSha256'] and headers['cache-control']=='no-store'
    rows.append({'case':case,'status':'PASS','wallMs':round((time.time()-tick)*1000,2),'result':result})
   _,workspace,_=request('/api/workspace');assert workspace['contextVersion']==0 and workspace['customer'] is None and workspace['account'] is None and workspace['advisory'] is None
  finally:
   child.terminate()
   try:child.wait(timeout=5)
   except subprocess.TimeoutExpired:child.kill();child.wait(timeout=5)
 text=log.read_text();assert all(row['result']['transcript'] not in text for row in rows);assert not any('"operation": "'+op in text for op in ['model.product_advisor','contextual_turn','billing_investigation'])
report={**freeze,'status':'PASS','trials':rows,'sourceFreezeVerified':all(hashlib.sha256((ROOT/f).read_bytes()).hexdigest()==h for f,h in sources.items()),'workspaceUnchanged':True,'transcriptAbsentFromLogs':True,'ownedGatewayCleaned':True,'recognizerQuality':'SMOKE_ONLY; original frozen synthetic accuracy failure retained'};p=out/f'voice-runtime-report-{key}.json';p.write_text(json.dumps(report,indent=2)+'\n');print(p);print(json.dumps(rows))
