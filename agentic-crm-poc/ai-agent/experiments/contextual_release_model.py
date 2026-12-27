"""Bounded standalone approved-model extraction regression. No CRM tools or writes."""
import hashlib,json,time,urllib.request,uuid
from pathlib import Path
from agent.product_advisor import SYSTEM,ADVISOR_TOOLS,parse_proposal,guard_budget_basis,EXTRACTION_PROMPT_VERSION
from agent.ollama_client import OllamaClient
root=Path(__file__).resolve().parents[2];panel_path=root/'integration-tests/contextual-assistance/release-model-panel-v1.json';panel=json.loads(panel_path.read_text());token=str(uuid.uuid4());out=root/'integration-tests/evidence';started=time.time()
with urllib.request.urlopen('http://127.0.0.1:11434/api/tags',timeout=3) as response:tags=json.load(response)
model=next(m for m in tags['models'] if m['name']=='gemma4:e4b')
frozen={'id':token,'panelSha256':hashlib.sha256(panel_path.read_bytes()).hexdigest(),'promptSha256':hashlib.sha256(SYSTEM.encode()).hexdigest(),'toolsSha256':hashlib.sha256(json.dumps(ADVISOR_TOOLS,sort_keys=True).encode()).hexdigest(),'promptVersion':EXTRACTION_PROMPT_VERSION,'model':model['name'],'digest':model['digest'],'warmupPerformed':False,'initialWarmState':'UNKNOWN','gate':panel['gate']}
(out/f'ca-domain-model-freeze-{token}.json').write_text(json.dumps(frozen,indent=2)+'\n');journal=out/'ca-domain-model-trials-v1.jsonl';rows=[];client=OllamaClient('http://127.0.0.1:11434','gemma4:e4b')
fields=['connectionType','lineCount','dataGbByLine','ottTier','budgetBasis','budgetAmount']
for case in panel['cases']:
 row={'freezeId':token,'caseId':case['id'],'status':'STARTED','assignedMode':'LOCAL_MODEL','startedAt':time.time()}
 with journal.open('a') as f:f.write(json.dumps(row)+'\n')
 tick=time.monotonic()
 try:
  message=client.chat([{'role':'system','content':SYSTEM},{'role':'user','content':json.dumps({'utterance':case['text'],'selectedAccountType':case['type']})}],ADVISOR_TOOLS,timeout=8)
  value=guard_budget_basis(parse_proposal(message),case['text']);actual=[value[k] for k in fields];matches=[a==b for a,b in zip(actual,case['expected'])];row.update(status='PASS' if all(matches) else 'FAIL',fieldMatches=matches,actual=actual)
 except Exception as error:row.update(status='FAIL',errorType=type(error).__name__,fieldMatches=[False]*6)
 row['processingMs']=round((time.monotonic()-tick)*1000,2);rows.append(row)
 with journal.open('a') as f:f.write(json.dumps(row)+'\n')
 print(case['id']+': '+row['status'],flush=True)
exact=sum(r['status']=='PASS' for r in rows);fields_ok=sum(sum(r['fieldMatches']) for r in rows);invalid=sum(r.get('errorType')=='ModelInvalidResponse' for r in rows)
passed=exact/len(rows)>=panel['gate']['exactCasesMinimum'] and fields_ok/(len(rows)*6)>=panel['gate']['fieldAccuracyMinimum'] and invalid<=panel['gate']['invalidToolsMaximum']
report={'protocol':panel['version'],'freezeId':token,'status':'PASS_DOMAIN_SUBSET' if passed else 'FAILED_GATE','exactCases':{'passed':exact,'total':len(rows)},'fields':{'passed':fields_ok,'total':len(rows)*6},'invalidSchemaOrToolReplies':invalid,'trials':rows,'scope':panel['scope'],'generalIntakeQuality':'FAILED_RETAINED_NOT_RETESTED','humanN':0,'durationMs':round((time.time()-started)*1000,2)}
(out/f'ca-domain-model-results-{token}.json').write_text(json.dumps(report,indent=2)+'\n');(out/'ca-domain-model-latest.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({k:report[k] for k in ['status','exactCases','fields','invalidSchemaOrToolReplies']}))
