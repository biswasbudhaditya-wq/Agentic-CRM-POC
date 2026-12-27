import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = process.env.CRM_TEST_UI_ORIGIN;
assert.ok(origin?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_subscription_journey_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-subscription-journey-'));
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let launchError; child.on('error', (error) => { launchError = error; });
let socket;
try {
  let port;
  for (let n = 0; n < 150; n++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((data) => data.split('\n')[0], () => null);
    if (port) break;
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before DevTools opened.');
    await wait(50);
  }
  assert.ok(port);
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0; const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data); const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id); clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result);
  });
  function send(method, params = {}) { return new Promise((resolve, reject) => {
    const call = ++id;
    const timer = setTimeout(() => { pending.delete(call); reject(new Error('Timed out: ' + method)); }, 12000);
    pending.set(call, { resolve, reject, timer });
    socket.send(JSON.stringify({ id: call, method, params }));
  }); }
  async function evaluate(expression) {
    const value = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (value.exceptionDetails) throw new Error(value.result.description ?? value.exceptionDetails.text);
    return value.result.value;
  }
  async function until(expression, label) {
    for (let n = 0; n < 500; n++) { if (await evaluate(expression)) return; await wait(50); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(-4500)')));
  }
  async function screenshot(name) {
    await evaluate('document.activeElement?.blur()');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  const errors=[], requests=[];
  socket.addEventListener('message',({data})=>{const event=JSON.parse(data);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);if(event.method==='Network.requestWillBeSent'){const r=event.params.request;requests.push({url:r.url,method:r.method,body:r.postData});}});
  const posts=()=>requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/api/workspace/selection').length;
  const button=(text)=>`Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()===${JSON.stringify(text)})`;
  async function click(text){await evaluate(button(text)+'.click()');}
  async function choose(selector,value){await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});const setter=Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set;setter.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el instanceof HTMLSelectElement?'change':'input',{bubbles:true}));})()`);}
  async function tab(key){await evaluate(`document.querySelector('#cws-tab-${key}').click()`);await until(`document.querySelector('#cws-tab-${key}')?.getAttribute('aria-selected')==='true'`,'tab '+key);}
  async function ready(){await until(`document.querySelector('#cws-account')&&!document.querySelector('#cws-account').disabled`,'scope ready');}
  async function account(ref){const id=await evaluate(`Array.from(document.querySelector('#cws-account').options).find(o=>o.textContent.includes('${ref}'))?.value`);assert.ok(id,ref+' offered');await choose('#cws-account',id);await ready();}
  async function context(){return await evaluate(`fetch('/api/workspace').then(r=>r.json())`);}
  async function selectCustomer(ref){
    if(await evaluate(`!!document.querySelector('.cws-header')`))await click('Change customer');
    await until(`document.querySelector('#p3-search-kind')!==null`,'customer search');
    await choose('#p3-search-kind','customerRef');await choose('#p3-search-live',ref);
    await evaluate(`document.querySelector('.p3-live-search').requestSubmit()`);
    await until(`document.querySelector('[aria-label="Customer results"]')?.innerText.includes('${ref}')`,'search result');
    await evaluate(`document.querySelector('[aria-label="Customer results"] .p3-text-action').click()`);
    await until(`document.querySelector('.cws-header')?.innerText.includes('${ref}')`,'verified customer header');await ready();
  }
  function sql(statement) {
    const result=spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',['-X','-w','-h','127.0.0.1','-d',process.env.CRM_TEST_DB,'-v','ON_ERROR_STOP=1','-qAtc',statement],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr); return result.stdout.trim();
  }
  assert.equal(sql('SELECT current_database()'),process.env.CRM_TEST_DB);
  assert.equal(sql(`SELECT count(*)>0 FROM pg_stat_activity WHERE datname=current_database() AND application_name LIKE 'crm_m4_poc3_subscription_journey_%'`),'t');
  const countOrders=()=>sql('SELECT count(*) FROM product_orders');
  const writes=(path)=>requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname===path);
  const inventoryCount=()=>sql("SELECT count(*) FROM product_inventory WHERE role='SUBSCRIPTION' AND status='ACTIVE'");
  async function enabled(label) {await until(button(label)+'&&!'+button(label)+".matches(':disabled')",'enabled '+label);}
  async function fillNeeds(selector='.p3-commercial-form') {
    await choose(selector+' input[inputmode="decimal"]','600.00');
    await choose(selector+' select','RECURRING');
    await choose(selector+' .p3-commercial-lines input','35');
    await choose(selector+' .p3-commercial-lines select','BASIC');
  }
  async function quoteReview() {
    await until(`!!document.querySelector('.cws-order-approval input')`,'exact quote review');
    assert.equal(await evaluate(`document.querySelector('.p3-order-review button.p3-primary').disabled`),true);
    assert.match(await evaluate(`document.querySelector('.p3-order-review').innerText`),/588.82/);
    await evaluate(`document.querySelector('.cws-order-approval input').click()`);
    await until(`!document.querySelector('.p3-order-review button.p3-primary').disabled`,'review acknowledgment');
  }
  async function saveSelected() {
    await enabled('Save reviewed draft quote');await click('Save reviewed draft quote');await quoteReview();
  }
  async function contextualAsk(message) {
    await until(`!!document.querySelector('#ca-message')&&!document.querySelector('#ca-message').disabled`,'assistant ready');
    await evaluate(`(()=>{const e=document.querySelector('#ca-message');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(message)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate(`document.querySelector('.ca-composer').requestSubmit()`);
  }
  let productRequest=0;
  async function contextualProducts() {
    const message='One postpaid line, 35 GB monthly, basic OTT, monthly budget 600.00, suggest product'+'.'.repeat(++productRequest);
    await contextualAsk(message);
    await until(`document.querySelector('.ca-request')?.innerText===${JSON.stringify(message)}&&!document.querySelector('#ca-message').disabled`,'new contextual objective published');
    await until(`!!document.querySelector('.ca-needs')||document.querySelector('.ca-choices')?.innerText.includes('Start this new advice request')`,'product needs or resume');
    if(await evaluate(`document.querySelector('.ca-choices')?.innerText.includes('Start this new advice request')`))await click('Start this new advice request');
    await until(`!!document.querySelector('.ca-review-approval input')&&!document.querySelector('.ca-review-approval input').matches(':disabled')`,'explicit needs review');
    await evaluate(`document.querySelector('.ca-review-approval input').click()`);
    await enabled('Confirm needs and find plans');await click('Confirm needs and find plans');
    await until(`!!document.querySelector('.ca-start-subscription')&&!document.querySelector('.ca-start-subscription').disabled`,'contextual candidate entry');
  }
  await send('Network.enable');await send('Page.enable');await send('Runtime.enable');
  await send('Page.navigate',{url:origin+'/poc3/customers'});
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`,'session');
  await selectCustomer('CRM-000001');
  await tab('subscriptions');await click('New subscription');
  await until(`!!document.querySelector('.cws-journey')`,'no-account entry');
  assert.match(await evaluate(`document.querySelector('.cws-journey').innerText`),/Choose a billing account first/);
  await account('BA-000001');await until(`document.querySelector('.p3-live-empty')?.innerText.includes('No subscriptions')`,'empty inventory');
  await account('BA-920002');await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('Choose an active billing account')`,'inactive account');
  assert.equal(await evaluate(button('New subscription')+'.disabled'),true);
  await account('BA-000001');await until(button('Add subscription')+'!==undefined','empty-state add action');
  const original=(await context()),initialSelections=posts();
  await click('Add subscription');await until(`!!document.querySelector('.cws-journey')`,'new entry');
  assert.match(await evaluate('location.pathname'),/\/customers\/CRM-000001\/subscriptions\/new$/);
  await click('Match plans with structured needs');await until(`!!document.querySelector('.p3-commercial-form')`,'structured form');
  await fillNeeds();await choose('.p3-commercial-form select','FIRST_PERIOD');
  await evaluate(`document.querySelector('.p3-commercial-form').requestSubmit()`);
  await until(`document.querySelector('.p3-commercial-results')?.innerText.includes('NO MATCH')`,'first-period no match');
  assert.equal(countOrders(),'0');assert.equal(sql('SELECT count(*) FROM quotes'),'0');
  await click('Use Product Advisor');await until(`document.querySelector('.cws-leave-dialog').open`,'mode-change guard');
  await click('Stay here');assert.equal(await evaluate(`document.querySelector('.p3-commercial-form input').value`),'600.00');
  await click('Use Product Advisor');await until(`document.querySelector('.cws-leave-dialog').open`,'explicit mode discard');
  await click('Discard and continue');await until(`!!document.querySelector('#p3-advisor-message')`,'advisor mounted');
  await click('Match plans with structured needs');await until(`!!document.querySelector('.p3-commercial-form')`,'structured return');
  await fillNeeds();await evaluate(`document.querySelector('.p3-commercial-form').requestSubmit()`);
  await until(`document.querySelector('.p3-commercial-candidate')?.innerText.includes('POST-499')`,'eligible configured plan');
  await click('Review price breakdown');await enabled('Save reviewed draft quote');
  assert.match(await evaluate(`document.querySelector('.p3-commercial-review').innerText`),/588.82/);
  assert.match(await evaluate(`document.querySelector('.p3-commercial-review').innerText`),/647.82/);
  assert.equal(countOrders(),'0');await screenshot('subscription-journey-price-desktop.png');
  await saveSelected();assert.equal(countOrders(),'0');assert.equal(sql('SELECT count(*) FROM quotes'),'1');
  // A lost response follows a real commit. Two clicks must still produce one trusted request.
  await evaluate(`(()=>{window.__journeyFetch=window.fetch.bind(window);window.fetch=async(...args)=>{const response=await window.__journeyFetch(...args);if(String(args[0])==='/api/product-orders/confirm'){await new Promise(r=>setTimeout(r,300));throw new TypeError('disposable lost-response fixture');}return response;};})()`);
  await evaluate(`(()=>{const b=document.querySelector('.p3-order-review button.p3-primary');b.click();b.click();})()`);
  await until(`!!document.querySelector('.cws-order-pending')&&!!document.querySelector('.p3-order-recovery')&&!document.querySelector('.p3-order-recovery button').disabled`,'unknown confirmation');
  const originalPending=await evaluate(`sessionStorage.getItem('crm.pending-order')`);
  assert.equal(writes('/api/product-orders/confirm').length,1);assert.equal(countOrders(),'1');assert.equal(inventoryCount(),'0');
  for(const name of ['billing','accounts','subscriptions']) {await tab(name);assert.equal(await evaluate(`!!document.querySelector('.cws-order-pending')`),true);assert.equal(await evaluate(`sessionStorage.getItem('crm.pending-order')`),originalPending);}
  await until(`!!document.querySelector('.p3-subscriptions')`,'pending subscriptions');assert.equal(await evaluate(button('New subscription')+'.disabled'),true);
  await screenshot('subscription-journey-recovery-desktop.png');
  await send('Page.reload');await ready();await until(`!!document.querySelector('.cws-order-pending')`,'recovery after refresh');
  assert.equal(await evaluate(`sessionStorage.getItem('crm.pending-order')`),originalPending);
  await click('Open order recovery');await until(`!!document.querySelector('.p3-order-recovery button')&&!document.querySelector('.p3-order-recovery button').disabled`,'recover original');
  await click('Check original transaction');await until(`document.querySelector('.p3-order-detail')?.innerText.includes('ACKNOWLEDGED')`,'verified acknowledged result');
  assert.equal(await evaluate(`sessionStorage.getItem('crm.pending-order')`),null);assert.equal(writes('/api/product-orders/confirm').length,1);
  const firstOrder=await evaluate('location.pathname.split("/").pop()');
  assert.match(await evaluate(`document.querySelector('.p3-order-detail').innerText`),/Activation pending/);
  const readCount=requests.filter(r=>new URL(r.url).pathname==='/api/orders/'+firstOrder).length;
  await wait(3400);assert.ok(requests.filter(r=>new URL(r.url).pathname==='/api/orders/'+firstOrder).length>readCount,'read-only status polling');
  sql('GRANT INSERT ON service_inventory TO agentic_crm_app');
  await until(`document.querySelector('.p3-order-detail')?.innerText.includes('Simulated fulfilment completed')`,'deterministic worker completes');
  await enabled('View account subscriptions');
  await evaluate(`(()=>{const original=window.fetch.bind(window);let once=true;window.fetch=async(...args)=>{if(once&&/\\/accounts\\/[^/]+\\/subscriptions/.test(String(args[0]))){once=false;return new Response(JSON.stringify({message:'Disposable inventory read unavailable'}),{status:503,headers:{'Content-Type':'application/json'}});}return original(...args);};})()`);
  await click('View account subscriptions');
  await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('Disposable inventory read unavailable')`,'completion separate from failed inventory read');
  assert.equal(inventoryCount(),'1');assert.equal(countOrders(),'1');await click('Refresh subscriptions');
  await until(`document.querySelector('.p3-subscription-card')?.innerText.includes('ACTIVE')`,'reread activated inventory');
  assert.equal(inventoryCount(),'1');assert.equal((await context()).account.id,original.account.id);assert.equal(posts(),initialSelections);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);await screenshot('subscription-journey-inventory-390px.png');
  await send('Emulation.clearDeviceMetricsOverride');
  // Changing the advisory in this session after publication invalidates the old candidate entry.
  await contextualProducts();
  const staleVersion=await evaluate(`(async()=>{const w=await(await fetch('/api/workspace')).json();const a=await(await fetch('/api/product-advisories/'+w.advisory.runId)).json();const {version,...needs}=a.needs;const r=await fetch('/api/product-advisories/'+a.runId+'/answers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:a.version,contextVersion:w.contextVersion,needsPatch:{...needs,budget:{amount:'650.00',basis:'RECURRING',hard:true}}})});if(!r.ok)throw Error(await r.text());return(await r.json()).version;})()`);
  assert.ok(staleVersion>1);await evaluate(`document.querySelector('.ca-start-subscription').click()`);
  await until(`document.querySelector('.cws-candidate-review')?.innerText.includes('stale')`,'stale candidate blocked');
  assert.equal(sql('SELECT count(*) FROM quotes'),'1');assert.equal(countOrders(),'1');
  await click('Back to subscriptions');await until(`!!document.querySelector('.p3-subscriptions')`,'back from stale candidate');
  assert.equal(await evaluate(`document.activeElement?.innerText`),'New subscription');
  await contextualProducts();await evaluate(`document.querySelector('.ca-start-subscription').click()`);
  await until(`document.querySelector('.cws-candidate-review')?.innerText.includes('POST-499')`,'fresh contextual product handoff');
  await enabled('Save reviewed draft quote');assert.equal(countOrders(),'1');await screenshot('subscription-journey-contextual-desktop.png');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.cws-candidate-review table')).borderCollapse`),'collapse');
  await screenshot('subscription-journey-contextual-390px.png');await send('Emulation.clearDeviceMetricsOverride');
  await saveSelected();await evaluate(`document.querySelector('.p3-order-review button.p3-primary').click()`);
  await until(`document.querySelector('.p3-order-detail')?.innerText.includes('Simulated fulfilment completed')`,'contextual-origin order completes');
  assert.equal(countOrders(),'2');await click('View account subscriptions');await until(`document.querySelectorAll('.p3-subscription-card').length===2`,'second inventory refresh');
  // Reuse the standalone Advisor's offline/manual fallback in the same customer frame.
  sql("REVOKE INSERT ON service_inventory FROM agentic_crm_app; DELETE FROM resource_inventory WHERE resource_type='SIM' AND status='AVAILABLE'");
  await click('New subscription');await click('Use Product Advisor');await until(`!!document.querySelector('#p3-advisor-message')`,'advisor entry');
  await evaluate(`(()=>{const e=document.querySelector('#p3-advisor-message');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'fixture unavailable one postpaid line');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('Ask Advisor');await until(`document.querySelector('.p3-advisor-state')?.innerText.includes('INCONCLUSIVE')`,'offline Advisor fallback');
  await fillNeeds();await evaluate(`document.querySelector('.p3-commercial-form').requestSubmit()`);await enabled('Find eligible plans');await click('Find eligible plans');
  await until(`!!document.querySelector('.p3-commercial-candidate')`,'manual confirmed Advisor recommendation');await click('Review exact price');await saveSelected();
  await evaluate(`document.querySelector('.p3-order-review button.p3-primary').click()`);await until(`document.querySelector('.p3-order-detail')?.innerText.includes('ACKNOWLEDGED')`,'third pending order');
  sql('GRANT INSERT ON service_inventory TO agentic_crm_app');await until(`document.querySelector('.p3-order-detail')?.innerText.includes('Order held')`,'recorded SIM fallout');
  assert.match(await evaluate(`document.querySelector('.p3-order-detail').innerText`),/SIM_UNAVAILABLE/);
  assert.equal(inventoryCount(),'2');assert.equal(await evaluate(button('View account subscriptions')+'===undefined'),true);
  const heldPath=await evaluate('location.pathname');const heldReads=requests.filter(r=>new URL(r.url).pathname==='/api/orders/'+heldPath.split('/').pop()).length;
  await wait(3400);assert.equal(requests.filter(r=>new URL(r.url).pathname==='/api/orders/'+heldPath.split('/').pop()).length,heldReads,'held stops polling');
  await tab('subscriptions');await until(`document.querySelectorAll('.p3-subscription-card').length===2`,'held inventory remains unchanged');
  assert.match(await evaluate(`document.querySelector('.cws-order-progress').innerText`),/HELD/);
  await account('BA-920001');await until(`document.querySelector('.p3-live-empty')?.innerText.includes('No subscriptions')`,'new account empty');
  assert.equal(await evaluate(`!!document.querySelector('.cws-order-progress')`),false);
  await account('BA-920003');await click('New subscription');await click('Match plans with structured needs');
  assert.match(await evaluate(`document.querySelector('.p3-commercial-form').innerText`),/per 30 days/);
  await choose('.p3-commercial-form input','700.00');await evaluate(`document.querySelector('#cws-tab-billing').click()`);await until(`document.querySelector('.cws-leave-dialog').open`,'cross-tab unsaved guard');
  await click('Stay here');assert.equal(await evaluate(`document.querySelector('.p3-commercial-form input').value`),'700.00');
  await evaluate(`document.querySelector('#cws-tab-billing').click()`);await until(`document.querySelector('.cws-leave-dialog').open`,'cross-tab discard');await click('Discard and continue');
  await until(`document.querySelector('#cws-tab-billing').getAttribute('aria-selected')==='true'`,'billing after discard');
  await send('Network.clearBrowserCookies');await tab('subscriptions');await until(`document.body.innerText.includes('CRM session unavailable')`,'session expiry');
  assert.equal(await evaluate(`!!document.querySelector('.p3-subscription-card')`),false);
  // Session loss cannot turn retained browser recovery data into a foreign write privilege.
  await evaluate(`sessionStorage.setItem('crm.pending-order',${JSON.stringify(originalPending)})`);
  await send('Page.navigate',{url:origin+'/poc3/customers'});
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`,'new foreign session');
  await selectCustomer('CRM-000001');await account('BA-000001');
  await click('Open order recovery');await until(`!!document.querySelector('.p3-order-recovery button')&&!document.querySelector('.p3-order-recovery button').disabled`,'retained foreign transaction');
  await click('Check original transaction');await until(`document.querySelector('.p3-order')?.innerText.includes('original session and its current quote review are required')`,'foreign recovery refused');
  assert.equal(await evaluate(button('Retry exact saved request')+'===undefined'),true);
  assert.equal(await evaluate(`sessionStorage.getItem('crm.pending-order')`),originalPending);
  assert.deepEqual(errors,[]);assert.equal(writes('/api/product-orders/confirm').length,3);
  await writeFile(new URL('./evidence/subscription-journey-verification.json',import.meta.url),JSON.stringify({result:'PASS',scope:'CUSTOMER_WORKSPACE_4_6_SUB_ENTRY_01_02',backend:'REAL_DISPOSABLE_POSTGRES_CORE_GATEWAY_WORKER',model:'SCRIPTED_NEEDS_EXTRACTION_AND_EXPLICIT_UNAVAILABLE_NOT_MODEL_QUALITY',orders:3,completedSubscriptions:2,heldOrders:1,confirmationPosts:3,runtimeExceptions:errors,cases:['empty/populated/no-account/inactive-account entry','recurring vs first-period budget','mode Stay/Discard','explicit quote save and exact reviewed order acknowledgment','double-click and real lost response: one original submission','cross-tab and refreshed original-key recovery','read-only progress polling and stop on held/completed','actual atomic inventory activation and reread','contextual stale/fresh candidate handoff','existing Advisor offline structured fallback','held SIM exhaustion leaves inventory unchanged','prepaid period labels','no redundant account selection','scope changes clear old order status','keyboard focus return','desktop/390px no overflow','expired session clears records','foreign session retains recovery and cannot retry','inventory read failure refreshes without repeating order']},null,2)+'\n');
  console.log('Subscription entry/journey/progress/recovery browser checks passed.');
} finally {
 socket?.close();if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
