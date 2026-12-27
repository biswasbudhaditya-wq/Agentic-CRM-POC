import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {appendFile,readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
const modes=['--poc3-ai-quality-billing-v2','--poc3-ai-quality','--poc3-contextual-investigations','--poc3-contextual-release','--poc3-contextual-customers','--poc3-contextual-commercial','--poc3-subscription-journey','--poc3-m12-invoices','--poc2-m2','--poc2-m3','--poc2-m4-intake','--poc3-m1-foundation'];
const id=randomUUID(),rows=[],sources={};
for(const f of ['ai-agent/agent/billing_investigation.py','ai-agent/agent/product_advisor.py','ai-agent/agent/ollama_client.py','ai-agent/agent/contextual_assistance.py','ai-agent/agent/contextual_intent.py','ai-agent/agent/contextual_investigations.py','crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar','database/migrations/V011__billing_evidence_revisions.sql','integration-tests/run-m4.mjs','integration-tests/ai-quality-gateway.mjs'])sources[f]=createHash('sha256').update(await readFile(new URL('../'+f,import.meta.url))).digest('hex');
await writeFile(new URL(`./evidence/aiq-regression-freeze-${id}.json`,import.meta.url),JSON.stringify({id,sources,modes,createdAt:new Date().toISOString()},null,2)+'\n');
for(const mode of modes){
 const row={id,mode,status:'STARTED',startedAt:new Date().toISOString()};await appendFile(new URL(`./evidence/aiq-regressions-${id}.jsonl`,import.meta.url),JSON.stringify(row)+'\n');const tick=performance.now();
 console.log('QUALITY REGRESSION START',mode);
 const child=spawn(process.execPath,['integration-tests/run-m4.mjs',mode],{env:process.env,stdio:'inherit'});const [exitCode]=await once(child,'exit');Object.assign(row,{status:exitCode===0?'PASS':'FAIL',exitCode,automatedSuiteMs:Math.round(performance.now()-tick),completedAt:new Date().toISOString()});rows.push(row);await appendFile(new URL(`./evidence/aiq-regressions-${id}.jsonl`,import.meta.url),JSON.stringify(row)+'\n');
 const changed=[];for(const[f,h]of Object.entries(sources))if(createHash('sha256').update(await readFile(new URL('../'+f,import.meta.url))).digest('hex')!==h)changed.push(f);
 await writeFile(new URL(`./evidence/aiq-regressions-${id}.json`,import.meta.url),JSON.stringify({id,status:rows.every(r=>r.status==='PASS')?'PASS':'FAIL',sources,sourceFreezeVerified:changed.length===0,changed,suites:rows,humanN:0},null,2)+'\n');
 console.log('QUALITY REGRESSION END',mode,row.status);
}
if(rows.some(r=>r.status!=='PASS'))process.exitCode=1;
