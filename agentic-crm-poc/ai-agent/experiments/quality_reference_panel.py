"""Frozen explicit reference parser evaluation, distinct from stateful browser checks."""
import hashlib,json,time,uuid
from pathlib import Path
from agent.contextual_assistance import named_scope
root=Path(__file__).resolve().parents[2];out=root/'integration-tests/evidence';key=str(uuid.uuid4())
source=root/'integration-tests/ai-quality/references-v1.json';data=json.loads(source.read_text())
files=[source,Path(__file__),root/'ai-agent/agent/contextual_assistance.py',root/'ai-agent/agent/contextual_intent.py'];hashes={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
freeze={'protocol':data['version'],'freezeId':key,'createdAt':time.time(),'sources':hashes,'gate':data['gate'],'scope':data['scope'],'caseIds':[c['id'] for c in data['cases']]}
(out/f'aiq-reference-freeze-{key}.json').write_text(json.dumps(freeze,indent=2)+'\n');rows=[]
for c in data['cases']:
 actual=named_scope(c['text']);expected={k:c[k] for k in ['customerRef','accountRef','ambiguous']};result={k:actual.get(k,False if k=='ambiguous' else None) for k in expected};rows.append({'caseId':c['id'],'expected':expected,'actual':result,'passed':result==expected})
report={**freeze,'passed':sum(r['passed'] for r in rows),'total':len(rows),'gatePassed':sum(r['passed'] for r in rows)/len(rows)>=data['gate']['minimum'],'sourceFreezeVerified':all(hashlib.sha256((root/f).read_bytes()).hexdigest()==h for f,h in hashes.items()),'rows':rows,'generalLlmReferencePolicy':'REJECTED_NOT_PROMOTED'}
p=out/f'aiq-reference-report-{key}.json';p.write_text(json.dumps(report,indent=2)+'\n');print(p);print(report['passed'],report['total'])
