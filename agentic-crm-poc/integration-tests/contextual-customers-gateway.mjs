import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
const base=process.env.AGENT_TEST_BASE_URL,origin=process.env.CRM_UI_ORIGIN;
assert.ok(base&&origin&&process.env.CRM_TEST_DB?.startsWith('agentic_crm_poc3_contextual_customers_test_'));
let assertions=0;
async function call(path,body,cookie,status=200){
 const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});
 const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));assertions++;return {v,cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
const owner=(await call('/session',{})).cookie,other=(await call('/session',{})).cookie;
const path='/contextual-assistance/runs';
async function settled(run,cookie=owner){for(let i=0;i<100;i++){run=(await call(path+'/'+run.runId,null,cookie)).v;if(run.state!=='RUNNING')return run;await wait(50);}throw Error('run did not settle');}
async function start(message,cookie=owner){const w=(await call('/workspace',null,cookie)).v;return settled((await call(path,{message,contextVersion:w.contextVersion,clientRequestId:randomUUID()},cookie,201)).v,cookie);}
async function action(run,kind,index=0,cookie=owner){const a=run.actions.find(a=>a.kind===kind);assert.ok(a,kind);return settled((await call(path+'/'+run.runId+'/actions',{contextVersion:run.scope.contextVersion,expectedRunVersion:run.version,clientRequestId:randomUUID(),actionId:a.actionId,...(a.choices.length?{choiceId:a.choices[index].choiceId}:{})},cookie)).v,cookie);}
let r=await start('Find customer Rahul Das.');assert.equal(r.cards[0].kind,'CUSTOMER_CHOICES');r=await action(r,'SELECT_CUSTOMER');assert.equal(r.cards[0].kind,'CUSTOMER_DETAIL');assert.equal(r.cards[0].data.customer.fullName,'Rahul Das');
r=await start('Show billing accounts.');assert.equal(r.cards[0].kind,'ACCOUNT_LIST');assert.equal(r.cards[0].data.items.length,2);
r=await start('Show subscriptions.');r=await action(r,'SELECT_ACCOUNT');assert.equal(r.cards[0].kind,'SUBSCRIPTION_LIST');assert.equal(r.cards[0].data.items.length,2);
const item=r.cards[0].data.items[0];r=await action(r,'READ_SUBSCRIPTION');assert.equal(r.cards[0].kind,'SUBSCRIPTION_DETAIL');assert.equal(r.cards[0].data.subscription.id,item.id);assert.equal(r.cards[0].data.subscription.accountRef,'BA-000001');
const attrs={fullName:'Contextual Gateway Fiction',mobile:'2025559910',identityRef:'DEMO-CA6GATEWAY',address:{line1:'10 Example Lane',city:'Example City',countryCode:'US',postalCode:'01234'}};
r=await start('Register a new customer. Details: '+JSON.stringify(attrs),other);
assert.equal(r.state,'NEEDS_REVIEW');const draft=r.cards[0].data.draft;assert.equal(draft.state,'READY',JSON.stringify(draft.validation));
await call('/drafts/'+draft.draftId,null,owner,404);
const w=(await call('/workspace',null,other)).v;
const ambiguous=await settled((await call(path+'/'+r.runId+'/turns',{message:'Yes.',contextVersion:w.contextVersion,expectedRunVersion:r.version,clientRequestId:randomUUID()},other)).v,other);
assert.equal(ambiguous.state,'NEEDS_DETAILS');
assert.equal((await call('/drafts/'+draft.draftId,null,other)).v.state,'READY');
const key=randomUUID(),transactionId=randomUUID();
async function confirm(){const response=await fetch(base+'/drafts/'+draft.draftId+'/confirm',{method:'POST',headers:{Origin:origin,Cookie:other,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({version:draft.version,transactionId}),signal:AbortSignal.timeout(10000)});const value=await response.json();assert.equal(response.status,201,JSON.stringify(value));return value;}
const [first,replay]=await Promise.all([confirm(),confirm()]);assert.deepEqual(first,replay);assert.equal(first.status,'SUCCEEDED');
assert.equal((await call('/transactions/'+transactionId,null,other)).v.customerId,first.customerId);
await writeFile(new URL('./evidence/ca-task6-gateway.json',import.meta.url),JSON.stringify({status:'PASS',httpAssertions:assertions,backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'SCRIPTED_EXPLICIT_INPUT_NOT_LIVE_MODEL_ACCURACY',cases:['customer search/detail','account facts','subscription list/detail','foreign draft','bare yes cannot confirm','explicit trusted confirmation','concurrent same-key replay','authoritative transaction recovery'],confirmedCustomers:1},null,2)+'\n');
console.log('Task6 gateway customer/read/registration checks passed.');
