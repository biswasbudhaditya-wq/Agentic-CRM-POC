import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
const base=process.env.AGENT_TEST_BASE_URL,origin=process.env.CRM_UI_ORIGIN,db=process.env.CRM_TEST_DB;
assert.match(db??'',/^agentic_crm_poc3_contextual_commercial_test_[a-z0-9_]+$/);
const sql=q=>{const r=spawnSync(process.env.CRM_TEST_PSQL??'psql',['-X','-w','-h','127.0.0.1','-d',db,'-v','ON_ERROR_STOP=1','-qAtc',q],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
let assertions=0;
async function call(path,body,cookie,status=200){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));assertions++;return {v,cookie:r.headers.get('set-cookie')?.split(';')[0]};}
const owner=(await call('/session',{})).cookie,other=(await call('/session',{})).cookie;
const path='/contextual-assistance/runs';
async function settled(r){for(let i=0;i<100;i++){r=(await call(path+'/'+r.runId,null,owner)).v;if(r.state!=='RUNNING')return r;await wait(50);}throw Error('run did not settle');}
async function start(message){const w=(await call('/workspace',null,owner)).v;return settled((await call(path,{message,contextVersion:w.contextVersion,clientRequestId:randomUUID()},owner,201)).v);}
async function action(r,kind,{index=0,needs}={}){const a=r.actions.find(x=>x.kind===kind);assert.ok(a,kind+JSON.stringify(r));return settled((await call(path+'/'+r.runId+'/actions',{contextVersion:r.scope.contextVersion,expectedRunVersion:r.version,clientRequestId:randomUUID(),actionId:a.actionId,...(a.choices.length?{choiceId:a.choices[index].choiceId}:{}),...(needs?{needs}:{})},owner)).v);}
async function select(ref){let r=await start('Find customer '+ref+'.');r=await action(r,'SELECT_CUSTOMER');assert.equal(r.cards[0].kind,'CUSTOMER_DETAIL');}
await select('CRM-000031');let r=await start('Show latest finalized invoice.');r=await action(r,'SELECT_ACCOUNT');assert.equal(r.cards[0].kind,'INVOICE_DETAIL',JSON.stringify(r));
const invoice=r.cards[0].data.invoice;
assert.equal(invoice.invoiceRef,'P2-INV-01-202610');
assert.equal(invoice.totalAmount,sql("SELECT total_amount FROM billing_invoices WHERE id='"+invoice.id+"'"));
assert.deepEqual(invoice.lines.map(l=>[l.id,l.amount]).sort(),JSON.parse(sql("SELECT json_agg(json_build_array(id,amount::text) ORDER BY id) FROM billing_invoice_lines WHERE invoice_id='"+invoice.id+"'")));
await call(path+'/'+r.runId,null,other,404);
r=await start('Show invoice for September 2026.');assert.equal(r.cards[0].data.invoice.invoiceRef,'P2-INV-01-202609');
r=await start('Show invoice for 2025-01.');assert.deepEqual(r.cards[0].data.items,[]);
r=await start('Show P2-INV-01-202609 invoice.');assert.equal(r.cards[0].data.invoice.periodStart,'2026-09-01');
r=await start('List invoices.');assert.equal(r.cards[0].kind,'INVOICE_LIST');r=await action(r,'READ_INVOICE');assert.equal(r.cards[0].kind,'INVOICE_DETAIL');
r=await start('Show invoice for October.');assert.equal(r.state,'FAILED');
r=await start('Is the invoice paid?');assert.equal(r.cards[0].data.code,'UNSUPPORTED_ACTION');
await select('CRM-000032');r=await start('Show invoice for September 2026.');r=await action(r,'SELECT_ACCOUNT');assert.ok(r.cards[0].data.invoice.lines.some(l=>l.amount==='-120.00'));
r=await start('Show invoice discount charges for September 2026.');assert.equal(r.cards[0].data.chargeAnswers[0].amount,'-120.00');assert.equal(r.cards[0].data.chargeAnswers[0].lineIds.length,1);
r=await start('Show invoice tax for September 2026.');assert.equal(r.cards[0].data.chargeAnswers[0].amount,null);
await select('CRM-000001');r=await start('Show latest invoice.');r=await action(r,'SELECT_ACCOUNT');assert.deepEqual(r.cards[0].data.items,[]);
r=await start('Show catalog POST-499.');assert.equal(r.cards[0].kind,'CATALOG_FACTS');assert.equal(r.cards[0].data.items[0].offeringRef,'POST-499');
r=await start('Customer Rahul wants a postpaid line, 35 GB monthly data, one basic OTT and monthly budget 600.00 rs, suggest product.');assert.equal(r.cards[0].kind,'PRODUCT_NEEDS',JSON.stringify(r));
const needs={...r.cards[0].data.advisory.needs,allowSharedData:false,guaranteedLineQuotaRequired:false};assert.equal(needs.budget.amount,'600.00');assert.equal(needs.lines[0].dataGb.value,35);
r=await action(r,'CONFIRM_NEEDS',{needs});let a=r.cards[0].data.advisory;assert.equal(a.status,'RECOMMENDED',JSON.stringify(r));assert.equal(a.candidates[0].label,'POST-499');assert.equal(a.candidates[0].price.recurringTotal,'588.82');assert.equal(a.candidates[0].price.firstPeriodTotal,'647.82');
let b={message:'Make budget 500',contextVersion:r.scope.contextVersion,expectedRunVersion:r.version,clientRequestId:randomUUID()};r=await settled((await call(path+'/'+r.runId+'/turns',b,owner)).v);a=r.cards[0].data.advisory;assert.equal(a.needs.budget.amount,'500.00');assert.equal(a.needs.lines[0].dataGb.value,35);assert.equal(a.needs.lines[0].ott.value,'BASIC');assert.equal(a.candidates.length,0);
r=await action(r,'CONFIRM_NEEDS',{needs:a.needs});assert.equal(r.cards[0].data.advisory.status,'NO_MATCH');
r=await start('Suggest a postpaid line, 35 GB, basic OTT and monthly budget 600.00; fixture unavailable.');r=await action(r,'RESOLVE_ADVISORY',{index:1});assert.equal(r.cards[0].data.advisory.executionMode,'MANUAL_FALLBACK');r=await action(r,'CONFIRM_NEEDS',{needs});assert.equal(r.cards[0].data.advisory.status,'RECOMMENDED');assert.equal(r.actualMode,'DETERMINISTIC');
await writeFile(new URL('./evidence/ca-tasks7-8-gateway.json',import.meta.url),JSON.stringify({status:'PASS',httpAssertions:assertions,backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'SCRIPTED_EXTRACTION_NOT_LIVE_MODEL_ACCURACY',cases:['latest and exact named/ISO/ref invoice','SQL exact lines/total','missing invoice/month','signed discount subtotal/exact line IDs and unavailable tax','cross-session denial','no payment inference','catalog facts','retained 35GB/basic/600 need','complete confirmation to actual eligible POST-499','500 budget correction/no-match','model offline inline fallback']},null,2)+'\n');
console.log('Tasks7/8 real gateway invoice/advice checks passed.');
