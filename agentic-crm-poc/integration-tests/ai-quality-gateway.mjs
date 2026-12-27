import {once} from 'node:events';
import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {spawnSync,spawn} from 'node:child_process';import {setTimeout as wait} from 'node:timers/promises';import {writeFile} from 'node:fs/promises';
const db=process.env.CRM_TEST_DB;assert.match(db??'',/^agentic_crm_poc3_ai_quality_test_[a-z0-9_]+$/);
function sql(statement){const r=spawnSync(process.env.CRM_TEST_PSQL,['-X','-w','-h','127.0.0.1','-d',db,'-v','ON_ERROR_STOP=1','-qAtc',statement],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
assert.equal(sql('SELECT current_database()'),db);assert.equal(sql("SELECT count(*)>0 FROM pg_stat_activity WHERE datname=current_database() AND application_name LIKE 'crm_m4_poc3_ai_quality_%'"),'t');
const customer='a0000000-0000-4000-8000-000000000031',account='a0000000-0000-4000-8002-000000000031';
const path=`/api/billing/customers/${customer}/accounts/${account}`;
async function core(suffix,revision){const r=await fetch(process.env.CRM_API_URL+path+suffix,{headers:{Authorization:'Bearer '+process.env.CRM_BILLING_READ_TOKEN,'X-CSR-Session':'ai-quality-test','X-Investigation-Step-Id':randomUUID(),...(revision?{'X-Billing-Revision':revision}:{})}});return[r.status,await r.json()];}
let [status,legacy]=await core('/comparison');assert.equal(status,200);assert.deepEqual(Object.keys(legacy).sort(),['changes','currency','current','delta','previous']);
let [snapshotStatus,snapshot]=await core('/comparison-snapshot');assert.equal(snapshotStatus,200);assert.deepEqual(snapshot.comparison,legacy);assert.match(snapshot.revision,/^\d+$/);
const change=legacy.changes.find(c=>c.category==='ROAMING_USAGE');const evidence=`/invoices/${legacy.current.id}/changes/${change.componentId}/usage`;
assert.equal((await core(evidence,snapshot.revision))[0],200);
// Same-ID ABA correction: content returns to the same value but revision must advance.
sql(`UPDATE billing_charge_components SET label=label||' correction' WHERE id='${change.componentId}'`);
assert.equal((await core(evidence,snapshot.revision))[0],409);
sql(`UPDATE billing_charge_components SET label=left(label,length(label)-11) WHERE id='${change.componentId}'`);
let [,afterAba]=await core('/comparison-snapshot');assert.deepEqual(afterAba.comparison,legacy);assert.ok(BigInt(afterAba.revision)>BigInt(snapshot.revision));assert.equal((await core(evidence,snapshot.revision))[0],409);
// Evidence-only change with stable invoice amounts/IDs is also bound.
sql(`UPDATE billing_usage_events SET occurred_on=occurred_on WHERE invoice_line_id='${change.currentLineId}'`);
assert.equal((await core(evidence,afterAba.revision))[0],409);
const [,fresh]=await core('/comparison-snapshot');assert.equal((await core(evidence,fresh.revision))[0],200);assert.equal((await core(evidence,'-1'))[0],400);
assert.equal(sql("SELECT has_table_privilege('agentic_crm_app','billing_evidence_revisions','UPDATE')"),'f');assert.equal(sql("SELECT has_table_privilege('agentic_crm_billing_reader','billing_evidence_revisions','SELECT')"),'t');
// A concurrent uncommitted correction cannot leak mixed evidence. The reader
// sees the old committed snapshot; after commit the same revision is rejected.
const writer=spawn(process.env.CRM_TEST_PSQL,['-X','-w','-h','127.0.0.1','-d',db,'-v','ON_ERROR_STOP=1','-qAt'],{stdio:['pipe','pipe','pipe']});
let writerOutput='',writerError='';writer.stderr.on('data',b=>writerError+=b);
const ready=new Promise((resolve,reject)=>{writer.stdout.on('data',b=>{writerOutput+=b;if(writerOutput.includes('AIQ_WRITER_READY'))resolve();});writer.once('error',reject);});
try{
 writer.stdin.write(`BEGIN; UPDATE billing_usage_events SET occurred_on=occurred_on WHERE invoice_line_id='${change.currentLineId}'; SELECT 'AIQ_WRITER_READY';\n`);
 await Promise.race([ready,wait(5000).then(()=>{throw new Error('Disposable concurrent writer did not become ready');})]);
 assert.equal((await core(evidence,fresh.revision))[0],200);
 const exited=once(writer,'exit');writer.stdin.end('COMMIT;\n');assert.equal((await exited)[0],0,writerError);
 assert.equal((await core(evidence,fresh.revision))[0],409);
}finally{if(writer.exitCode===null){writer.stdin.end('ROLLBACK;\n');writer.kill('SIGTERM');}}
// Every authoritative source table must advance the account revision; rollback
// advances neither data nor version. These no-op writes are disposable only.
for(const table of ['billing_invoices','billing_charge_components','billing_invoice_lines','billing_usage_events','billing_discount_applications','billing_order_changes','billing_subscription_snapshots']){
 const target=sql(`SELECT billing_account_id FROM ${table} LIMIT 1`);assert.ok(target,table);
 const before=sql(`SELECT revision FROM billing_evidence_revisions WHERE billing_account_id='${target}'`);
 sql(`UPDATE ${table} SET billing_account_id=billing_account_id WHERE billing_account_id='${target}'`);
 const after=sql(`SELECT revision FROM billing_evidence_revisions WHERE billing_account_id='${target}'`);assert.ok(BigInt(after)>BigInt(before),table);
 sql(`BEGIN; UPDATE ${table} SET billing_account_id=billing_account_id WHERE billing_account_id='${target}'; ROLLBACK`);
 assert.equal(sql(`SELECT revision FROM billing_evidence_revisions WHERE billing_account_id='${target}'`),after);
}
const origin=process.env.CRM_TEST_UI_ORIGIN;const opened=await fetch(process.env.AGENT_TEST_BASE_URL+'/session',{method:'POST',headers:{Origin:origin}});assert.equal(opened.status,200);const cookie=opened.headers.get('set-cookie').split(';')[0];
async function gateway(route,body){const r=await fetch(process.env.AGENT_TEST_BASE_URL+route,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const v=await r.json();assert.ok(r.status>=200&&r.status<300,JSON.stringify(v));return v;}
async function settle(run){for(let i=0;i<300&&run.state==='RUNNING';i++){await wait(50);run=await gateway('/contextual-assistance/runs/'+run.runId);}assert.notEqual(run.state,'RUNNING');return run;}
async function action(run,kind,index=0,needs){const offered=run.actions.find(a=>a.kind===kind);assert.ok(offered,kind+': '+JSON.stringify(run));return settle(await gateway('/contextual-assistance/runs/'+run.runId+'/actions',{actionId:offered.actionId,expectedRunVersion:run.version,contextVersion:run.scope.contextVersion,clientRequestId:randomUUID(),...(offered.choices.length?{choiceId:offered.choices[index].choiceId}:{}),...(needs?{needs}:{})}));}
const cases=[{text:'Customer Hindol wants postpaid line, 35 GB monthly data and one basic OTT. his monthly budget is 499 rs including tax.',budget:'499.00',data:35,expected:'NO_MATCH'},
{text:'suggest a suitable product for dev patel, who wants a post paid line with 45 GB of monthly data and one basic OTT. She want to pay 599 rs monthly including the tax.',budget:'599.00',data:45,expected:'RECOMMENDED'}];
const results=[];
for(const c of cases){let w=await gateway('/workspace');let run=await settle(await gateway('/contextual-assistance/runs',{message:c.text,contextVersion:w.contextVersion,clientRequestId:randomUUID()}));
 if(run.actions.some(a=>a.kind==='RESOLVE_CONFLICT'))run=await action(run,'RESOLVE_CONFLICT',1);
 if(run.actions.some(a=>a.kind==='SELECT_CUSTOMER'))run=await action(run,'SELECT_CUSTOMER');
 if(run.actions.some(a=>a.kind==='SELECT_ACCOUNT'))run=await action(run,'SELECT_ACCOUNT');
 if(run.actions.some(a=>a.kind==='RESOLVE_ADVISORY'))run=await action(run,'RESOLVE_ADVISORY',1);
 const card=run.cards.find(c=>c.kind==='PRODUCT_NEEDS');assert.ok(card,JSON.stringify(run));assert.equal(card.data.advisory.needs.budget.amount,c.budget);
 run=await action(run,'CONFIRM_NEEDS',0,{connectionType:'POSTPAID',budget:{amount:c.budget,basis:'RECURRING',hard:true},lines:[{lineKey:'L1',dataGb:{value:c.data,hard:true},ott:{value:'BASIC',hard:true}}],allowSharedData:false,guaranteedLineQuotaRequired:false});
 const result=run.cards.find(c=>c.kind==='PRODUCT_RESULTS');assert.equal(result.data.advisory.status,c.expected);if(c.expected==='RECOMMENDED'){assert.equal(result.data.advisory.candidates[0].label,'POST-499');assert.equal(result.data.advisory.candidates[0].price.recurringTotal,'588.82');}results.push({expected:c.expected,actual:result.data.advisory.status});}
assert.equal(sql('SELECT count(*) FROM quotes'),'0');
await writeFile(new URL('./evidence/ai-quality-gateway.json',import.meta.url),JSON.stringify({status:'PASS',model:'SCRIPTED_EXTRACTION_NOT_LIVE_QUALITY',ownerCases:results,checks:['legacy comparison wire unchanged','same-ID ABA revision rejection','evidence-only mutation rejection','fresh revision succeeds','invalid revision denied','reader/app privilege boundaries','concurrent old snapshot then post-commit rejection','all seven table triggers; transaction rollback preserves revision','tax/budget pay/spaced type/lowercase name','499 gross no match;599 gross recommendation','no quote/order/business dispatch']},null,2)+'\n');console.log('AI quality revision and exact owner requests passed against disposable Core/gateway.');
