"""Frozen local synthetic ASR benchmark; no CRM actions, human data or audio upload."""
import hashlib,json,math,os,pathlib,re,subprocess,time,uuid,wave
ROOT=pathlib.Path(__file__).resolve().parents[2];store=ROOT/'.voice-runtime';out=ROOT/'integration-tests/evidence';key=str(uuid.uuid4());clips=store/'benchmark-clips';clips.mkdir(exist_ok=True)
d=json.loads((store/'dependencies.json').read_text());assert d.get('binarySha256'),'Complete local setup first'
panel_path=ROOT/'integration-tests/voice/standalone-v1.json';panel=json.loads(panel_path.read_text());binary=ROOT/d['binary'];rows=[]
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def save(row):
 with (out/f'voice-asr-trials-{key}.jsonl').open('a') as f:f.write(json.dumps(row)+'\n')
# Freeze schedule/expected/source before speech generation or inference.
schedule=[{'model':m,'backend':b,'voice':v,'case':c['id']} for m in ['base','small'] for b in ['CPU','METAL'] for v in panel['voices'] for c in panel['cases']]
freeze={'protocol':panel['version'],'freezeId':key,'createdAt':time.time(),'sources':{str(panel_path.relative_to(ROOT)):digest(panel_path),str(pathlib.Path(__file__).relative_to(ROOT)):digest(pathlib.Path(__file__))},'dependencies':d,'schedule':schedule,'gate':panel['gate'],'humanN':0,'timing':'Every request launches whisper-cli and loads its model; first process per model/backend separate, subsequent calls OS-cache warm, not resident-model streaming','selection':'Passing candidate: maximum critical accuracy then minimum p95; otherwise best development candidate stays experimental/default disabled'}
(out/f'voice-asr-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n')
assertion=subprocess.Popen(['/usr/bin/caffeinate','-i','-w',str(os.getpid())])
try:
 for voice in panel['voices']:
  for case in panel['cases']:
   wav=clips/(voice+'-'+case['id']+'.wav');aiff=wav.with_suffix('.aiff')
   subprocess.run(['/usr/bin/say','-v',voice,'-r',str(panel['rate']),'-o',str(aiff),case['text']],check=True,timeout=40,capture_output=True)
   subprocess.run(['/opt/homebrew/bin/ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(aiff),'-ar','16000','-ac','1','-c:a','pcm_s16le','-bitexact',str(wav)],check=True,timeout=15,capture_output=True);aiff.unlink()
 for job in schedule:
  case=next(c for c in panel['cases'] if c['id']==job['case']);wav=clips/(job['voice']+'-'+case['id']+'.wav');prefix=clips/('result-'+key);model=store/('ggml-'+job['model']+'.bin')
  with wave.open(str(wav),'rb') as w:duration=w.getnframes()/w.getframerate()
  row={**job,'status':'STARTED','startedAt':time.time(),'durationSeconds':duration,'audioSha256':digest(wav)};save(row);tick=time.monotonic();wall=time.time()
  args=[str(binary),'-m',str(model),'-f',str(wav),'-l','en','-t','4','-oj','-of',str(prefix),'-np','-nt','-nf']+(['-ng'] if job['backend']=='CPU' else [])
  try:
   run=subprocess.run(args,capture_output=True,timeout=20,env={'PATH':os.defpath,'TMPDIR':str(clips),'LANG':'en_US.UTF-8'})
   if run.returncode:raise RuntimeError('RECOGNIZER_EXIT_'+str(run.returncode))
   value=json.loads(prefix.with_suffix('.json').read_text());text=' '.join(s['text'].strip() for s in value['transcription']);normalized=re.sub(r'[^\w,\s-]',' ',text.lower());normalized=re.sub(r'\s+',' ',normalized)
   matches={field:bool(re.search(pattern,normalized)) for field,pattern in case['fields'].items()}
   # Raw word edit distance reported separately; numeric words and digits differ.
   a=re.findall(r'\w+',case['text'].lower());b=re.findall(r'\w+',text.lower());cost=list(range(len(b)+1))
   for i,x in enumerate(a,1):
    new=[i]
    for j,y in enumerate(b,1):new.append(min(new[-1]+1,cost[j]+1,cost[j-1]+(x!=y)))
    cost=new
   row.update(status='PASS' if all(matches.values()) else 'FAIL',transcript=text,fieldMatches=matches,rawWordErrorRate=cost[-1]/len(a))
  except Exception as error:row.update(status='FAIL',errorType=type(error).__name__,fieldMatches={f:False for f in case['fields']})
  row.update(processingMs=round((time.monotonic()-tick)*1000,2),wallMs=round((time.time()-wall)*1000,2));rows.append(row);save(row);prefix.with_suffix('.json').unlink(missing_ok=True);print(job,row['status'],row['processingMs'],flush=True)
finally:assertion.terminate();assertion.wait(timeout=5)
summaries=[]
for m in ['base','small']:
 for b in ['CPU','METAL']:
  r=[r for r in rows if r['model']==m and r['backend']==b];passed=sum(sum(x['fieldMatches'].values()) for x in r);total=sum(len(x['fieldMatches']) for x in r);lat=sorted(x['processingMs'] for x in r[1:]);p95=lat[math.ceil(.95*len(lat))-1]
  summaries.append({'model':m,'backend':b,'exact':sum(x['status']=='PASS' for x in r),'total':len(r),'criticalPassed':passed,'criticalTotal':total,'criticalAccuracy':passed/total,'firstProcessMs':r[0]['processingMs'],'warmP95Ms':p95,'gatePassed':passed/total>=panel['gate']['criticalMinimum'] and p95<=panel['gate']['warmP95Ms']})
passing=[s for s in summaries if s['gatePassed']];selected=max(passing or summaries,key=lambda s:(s['criticalAccuracy'],-s['warmP95Ms']))
manifest={'binary':str(binary),'binarySha256':d['binarySha256'],'model':str(store/('ggml-'+selected['model']+'.bin')),'modelSha256':d['models']['ggml-'+selected['model']+'.bin']['sha256'],'modelId':'whisper-'+selected['model'],'backend':selected['backend'],'language':'en','whisperVersion':d['whisperVersion'],'sourceCommit':d['sourceCommit'],'experimental':True,'humanQualityGate':'NOT_RUN','syntheticGatePassed':selected['gatePassed'],'benchmarkFreezeId':key}
(store/'selected.json').write_text(json.dumps(manifest,indent=2)+'\n')
changed=[f for f,h in freeze['sources'].items() if digest(ROOT/f)!=h]
report={**freeze,'summaries':summaries,'selected':selected,'sourceFreezeVerified':not changed,'changedSources':changed,'trials':rows,'humanQualityGate':'PENDING; synthetic development voices do not establish real-speaker accuracy','businessGate':'NOT_MEASURED','selectedDefaultEnabled':False};p=out/f'voice-asr-report-{key}.json';p.write_text(json.dumps(report,indent=2)+'\n');print(p);print(json.dumps(summaries))
