import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
const base=process.env.AGENT_TEST_BASE_URL,origin=process.env.CRM_UI_ORIGIN,db=process.env.CRM_TEST_DB;
assert.match(db??'',/^agentic_crm_poc3_m11_diagnostic_test_[a-z0-9_]+$/);
const sql=q=>{const r=spawnSync(process.env.CRM_TEST_PSQL??'psql',['-X','-w','-h','127.0.0.1','-d',db,'-v','ON_ERROR_STOP=1','-qAtc',q],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
let assertions=0;
async function call(path,body,cookie,status=200){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));assertions++;return {v,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
const owner=(await call('/session',{})).cookie,other=(await call('/session',{})).cookie,path='/contextual-assistance/runs';
async function settled(r){for(let i=0;i<130;i++){r=(await call(path+'/'+r.runId,null,owner)).v;if(r.state!=='RUNNING')return r;await wait(50);}throw Error('run did not settle');}
async function start(message){const w=(await call('/workspace',null,owner)).v;return settled((await call(path,{message,contextVersion:w.contextVersion,clientRequestId:randomUUID()},owner,201)).v);}
async function action(r,kind,index=0){const a=r.actions.find(x=>x.kind===kind);assert.ok(a,kind+JSON.stringify(r));return settled((await call(path+'/'+r.runId+'/actions',{contextVersion:r.scope.contextVersion,expectedRunVersion:r.version,clientRequestId:randomUUID(),actionId:a.actionId,...(a.choices.length?{choiceId:a.choices[index].choiceId}:{})},owner)).v);}
async function select(ref){let r=await start('Find customer '+ref+'.');r=await action(r,'SELECT_CUSTOMER');assert.equal(r.cards[0].kind,'CUSTOMER_DETAIL');}
await select('CRM-000031');let r=await start('Why did the bill increase?');r=await action(r,'SELECT_ACCOUNT');let d=r.cards[0].data;assert.equal(r.cards[0].kind,'BILLING_ANALYSIS',JSON.stringify(r));assert.equal(d.analysis.explainedDelta,'120.00');assert.equal(d.analysis.unexplainedDelta,'0.00');assert.equal(d.analysis.modelCalls,0);assert.equal(d.analysis.comparison.current.invoiceRef,'P2-INV-01-202610');
r=await action(r,'RUN_BILLING_AI');d=r.cards[0].data;assert.equal(d.quality,'REVISION_BOUND_AI_CANDIDATE');assert.match(r.cards[0].sourceRevision,/^\d+$/);assert.equal(d.analysis.explainedDelta,'120.00');assert.equal(d.analysis.modelCalls,0);assert.equal(d.analysis.executionPolicy,'LARGEST_SUPPORTED_FIRST_V1');assert.equal(r.actualMode,'DETERMINISTIC');assert.equal(r.cards[0].status,'PARTIAL');await call(path+'/'+r.runId,null,other,404);
// A combined-cause fixture still uses AI after the deterministic first read.
await select('CRM-000034');r=await start('Why did the bill increase?');r=await action(r,'SELECT_ACCOUNT');r=await action(r,'RUN_BILLING_AI');assert.ok(r.cards[0].data.analysis.modelCalls>0);assert.ok(['AI_ASSISTED','MIXED'].includes(r.actualMode));assert.equal(r.cards[0].data.analysis.executionPolicy,'LARGEST_SUPPORTED_FIRST_V1');
await select('CRM-000031');r=await start('Why did the bill increase?');r=await action(r,'SELECT_ACCOUNT');
r=await start('Investigate wrong roaming charges on the bill.');d=r.cards[0].data;assert.equal(d.analysis.category,'ROAMING_USAGE');assert.equal(d.currentCharges.recordedTotal,'120.00');assert.equal(d.analysis.mode,'DETERMINISTIC');
r=await start('What would the bill be without roaming?');d=r.cards[0].data;assert.equal(d.analysis.hypothetical.hypotheticalCurrentTotal,'600.00');assert.equal(d.analysis.hypothetical.excludedCurrentAmount,'120.00');
r=await start('This bill is wrong.');assert.equal(r.state,'NEEDS_DETAILS');assert.ok(r.actions.some(a=>a.kind==='RUN_BILLING'));
r=await start('Compare invoices for 2025-09 and 2025-10.');assert.equal(r.state,'NEEDS_DETAILS');assert.equal(r.cards[0].kind,'LIMITATION');r=await action(r,'USE_SUPPORTED_COMPARISON');assert.equal(r.cards[0].data.analysis.comparison.current.invoiceRef,'P2-INV-01-202610');
await select('CRM-000037');r=await start('Why is the bill unchanged?');r=await action(r,'SELECT_ACCOUNT');d=r.cards[0].data;assert.equal(d.analysis.status,'NO_INCREASE');assert.equal(d.analysis.explainedDelta,'40.00');assert.equal(d.analysis.unexplainedDelta,'-40.00');assert.equal(r.cards[0].status,'PARTIAL');
r=await start('Investigate wrong roaming bill charges.');d=r.cards[0].data;assert.equal(d.currentCharges.recordedTotal,'40.00');assert.match(d.currentCharges.note,/does not close/);
await select('CRM-000038');r=await start('Explain the decrease in the bill.');r=await action(r,'SELECT_ACCOUNT');assert.equal(r.cards[0].data.analysis.explainedDelta,'-40.00');assert.equal(r.cards[0].data.analysis.unexplainedDelta,'0.00');
await select('CRM-000035');r=await start('Show evidence gaps for the bill.');r=await action(r,'SELECT_ACCOUNT');assert.ok(r.cards[0].data.analysis.gaps.length>0);
await select('CRM-000001');r=await start('Show order status.');r=await action(r,'SELECT_ACCOUNT');assert.equal(r.cards[0].kind,'ORDER_LIST');assert.equal(r.cards[0].data.items.length,2);
let offered=r.actions.find(a=>a.kind==='READ_ORDER');let held=offered.choices.findIndex(c=>c.label.includes('HELD'));assert.ok(held>=0);r=await action(r,'READ_ORDER',held);d=r.cards[0].data;assert.equal(d.order.status,'HELD');const heldRef=d.order.orderRef;assert.equal(r.cards[0].sourceRevision,String(d.order.version));assert.equal(d.diagnosis,null);
r=await action(r,'DIAGNOSE_ORDER');d=r.cards[0].data;assert.equal(d.diagnosis.status,'EXPLAINED');assert.equal(d.diagnosis.findings[0].reasonCode,'SIM_UNAVAILABLE');assert.equal(d.diagnosis.executionMode,'DETERMINISTIC');
r=await action(r,'DIAGNOSE_ORDER',1);assert.equal(r.cards[0].data.diagnosis.executionMode,'AI_ASSISTED');
const completedRef=sql("SELECT order_ref FROM product_orders WHERE status='COMPLETED'");r=await start('Explain order '+completedRef+'.');assert.equal(r.cards[0].data.order.status,'COMPLETED');assert.equal(r.cards[0].data.diagnosis.status,'NO_BLOCKER');
r=await start('Show ORD-999999 status.');assert.deepEqual(r.cards[0].data.items,[]);
r=await start('Retry order '+heldRef+'.');assert.equal(r.cards[0].data.code,'UNSUPPORTED_ACTION');
await select('CRM-000031');r=await start('Show '+heldRef+' order status.');r=await action(r,'SELECT_ACCOUNT');assert.deepEqual(r.cards[0].data.items,[],'foreign order must not disclose details');
await writeFile(new URL('./evidence/ca-tasks9-10-gateway.json',import.meta.url),JSON.stringify({status:'PASS',httpAssertions:assertions,backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'SCRIPTED_TOOL_SELECTION_NOT_LIVE_MODEL_QUALITY',cases:['signed full comparison','provisional bounded AI and exact reconciliation','recorded category dispute','hypothetical arithmetic','ambiguous issue and explicit unsupported-pair choice','zero delta offsetting evidence','unchanged dispute remains open','negative delta','evidence gaps','multiple orders/explicit choice','real HELD historical SIM fallout','rules and validated AI diagnosis','completed order no blocker','unknown/foreign order not substituted','no business retry']},null,2)+'\n');
console.log('Tasks9/10 real billing/order contextual gateway checks passed.');
