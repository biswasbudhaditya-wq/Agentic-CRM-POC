import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
const base=process.env.AGENT_TEST_BASE_URL,origin=process.env.CRM_UI_ORIGIN;
assert.ok(base&&origin&&process.env.CRM_TEST_DB?.startsWith('agentic_crm_poc3_contextual_test_'));
let count=0;
async function request(path,body,cookie,status=200,method=body?'POST':'GET'){
  const response=await fetch(base+path,{method,headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});
  const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));count++;
  if(path.startsWith('/contextual-assistance/')){assert.equal(response.headers.get('cache-control'),'no-store');count++;}
  return {value,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
const cookie=(await request('/session',{},null)).cookie;
const other=(await request('/session',{},null)).cookie;
const root='/contextual-assistance/runs';
const start=(message,version)=>({message,contextVersion:version,clientRequestId:randomUUID()});
async function settled(run,owner=cookie){for(let i=0;i<100;i++){run=(await request(root+'/'+run.runId,null,owner)).value;if(run.state!=='RUNNING')return run;await wait(50);}throw Error('Assistance did not settle');}
async function action(run,kind,index=0){const a=run.actions.find(x=>x.kind===kind);assert.ok(a,kind);
 const body={contextVersion:run.scope.contextVersion,expectedRunVersion:run.version,clientRequestId:randomUUID(),actionId:a.actionId,...(a.choices.length?{choiceId:a.choices[index].choiceId}:{})};
 return {run:await settled((await request(root+'/'+run.runId+'/actions',body,cookie)).value),body};}
const firstBody=start('Customer Rahul Das wants a postpaid line, 35 GB and basic OTT with monthly budget ₹600.',0);
let run=await settled((await request(root,firstBody,cookie,201)).value);
assert.equal(run.state,'NEEDS_SCOPE');assert.equal(run.cards[0].kind,'CUSTOMER_CHOICES');
assert.equal((await request('/workspace',null,cookie)).value.customer,null);
await request(root+'/'+run.runId,null,other,404);
await request(root+'/'+run.runId+'/actions',{contextVersion:0,expectedRunVersion:run.version,clientRequestId:randomUUID(),actionId:randomUUID()},cookie,422);
run=(await action(run,'SELECT_CUSTOMER')).run;
assert.equal(run.scope.customerRef,'CRM-000001');assert.equal(run.scope.accountRef,null);
run=(await action(run,'SELECT_ACCOUNT')).run;
assert.equal(run.state,'COMPLETED');assert.equal(run.scope.accountRef,'BA-000001');assert.equal(run.cards[0].data.code,'DOMAIN_NOT_CONNECTED');
const current=(await request('/workspace',null,cookie)).value;
await request(root,firstBody,cookie,200);
assert.equal((await request('/workspace',null,cookie)).value.contextVersion,current.contextVersion);
run=await settled((await request(root,start('Show the latest invoice.',current.contextVersion),cookie,201)).value);
assert.equal(run.scope.accountRef,'BA-000001');assert.equal(run.cards[0].data.code,'DOMAIN_NOT_CONNECTED');
assert.equal((await request('/workspace',null,cookie)).value.contextVersion,current.contextVersion);
await request(root,start('Show latest invoice.',0),cookie,409);
run=await settled((await request(root,start('Show invoice for CRM-000002.',current.contextVersion),cookie,201)).value);
assert.ok(run.actions.some(a=>a.kind==='RESOLVE_CONFLICT'));
run=(await action(run,'RESOLVE_CONFLICT')).run;
assert.equal(run.scope.customerRef,'CRM-000001');
run=await settled((await request(root,start('Refund this charge.',current.contextVersion),cookie,201)).value);
assert.equal(run.cards[0].data.code,'UNSUPPORTED_ACTION');
await request(root,{...start('Yes.',current.contextVersion),tool:'confirm_order'},cookie,400);
await request(root,start('\u0000',current.contextVersion),cookie,400);
const duplicate=await settled((await request(root,start('Customer Priya Sen wants a postpaid plan.',0),other,201)).value,other);
assert.equal(duplicate.actions.find(a=>a.kind==='SELECT_CUSTOMER').choices.length,2);
await writeFile(new URL('./evidence/ca-tasks-3-5-gateway.json',import.meta.url),JSON.stringify({status:'PASS',httpAssertions:count,backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'OFFLINE',domainAnswers:'NOT_CONNECTED_TASKS_6_10',cases:['inline explicit customer/account','duplicate identity choice','existing account reuse','replay/conflict','foreign run','forged choice','scope conflict','unsupported write','strict ingress']},null,2)+'\n');
console.log('Contextual gateway checks passed:',count,'HTTP assertions.');
