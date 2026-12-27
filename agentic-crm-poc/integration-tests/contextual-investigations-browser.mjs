import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = process.env.CRM_TEST_UI_ORIGIN;
assert.ok(origin?.startsWith('http://127.0.0.1:'));
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m11_diagnostic_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-contextual-investigations-'));
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let launchError; child.on('error', (error) => { launchError = error; });
let socket;
try {
  let port;
  for (let n = 0; n < 300; n++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((data) => data.split('\n')[0], () => null);
    if (port) break;
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before DevTools opened.');
    await wait(100);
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
    for (let n = 0; n < 200; n++) { if (await evaluate(expression)) return; await wait(100); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(0,1200)')));
  }
  async function screenshot(name) {
    await evaluate('document.activeElement?.blur()');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  const errors=[], requests=[];
  socket.addEventListener('message',({data})=>{const event=JSON.parse(data);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);if(event.method==='Network.requestWillBeSent'){const r=event.params.request;requests.push({url:r.url,method:r.method});}});


  const text=()=>evaluate('document.querySelector(".p3-contextual").innerText');
  const click=async(label)=>{await until(`Array.from(document.querySelectorAll('.p3-contextual button')).some(b=>b.innerText.trim()===${JSON.stringify(label)}&&!b.disabled)`,'enabled button '+label);await evaluate(`Array.from(document.querySelectorAll('.p3-contextual button')).find(b=>b.innerText.trim()===${JSON.stringify(label)}).click()`);};
  const type=async(value)=>evaluate(`(()=>{const e=document.querySelector('#ca-message');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const ask=async(value)=>{await type(value);await evaluate('document.querySelector(".ca-composer").requestSubmit()');};
  const has=(text)=>`document.querySelector('.p3-contextual')?.innerText.includes(${JSON.stringify(text)})`;
  async function panelShot(name){const clip=await evaluate('(()=>{const r=document.querySelector(".p3-contextual").getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1};})()');const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});await writeFile(fileURLToPath(new URL('./evidence/'+name,import.meta.url)),Buffer.from(shot.data,'base64'));}
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Page.navigate',{url:origin+'/poc3'});await until('!!document.querySelector("#ca-message")&&!document.querySelector("#ca-message").disabled','session');
  await ask('Find customer CRM-000031.');await until(`Array.from(document.querySelectorAll('.ca-choices button')).some(b=>b.innerText.includes('CRM-000031')&&!b.disabled)`,'billing customer choice');
  const billingCustomer=await evaluate(`Array.from(document.querySelectorAll('.ca-choices button')).find(b=>b.innerText.includes('CRM-000031')).innerText`);await click(billingCustomer);await until(has('Verified customer information'),'selected billing customer');
  await ask('Why did the bill increase?');await click('BA-000031 · POSTPAID');await until(has('Billing investigation · EXPLAINED'),'billing investigation');assert.match(await text(),/120.00/);assert.match(await text(),/P2-INV-01-202610/);
  await panelShot('ca-tasks9-10-billing-desktop.png');
  await click('Run bounded AI comparison (review required)');await until(has('Revision-bound candidate.'),'AI explicitly provisional');
  await ask('What would the bill be without roaming?');await until(has('Hypothetical arithmetic only'),'hypothetical');assert.match(await text(),/600.00/);
  await ask('Find customer CRM-000037.');await until(`Array.from(document.querySelectorAll('.ca-choices button')).some(b=>b.innerText.includes('CRM-000037')&&!b.disabled)`,'unchanged customer choice');const unchanged=await evaluate(`Array.from(document.querySelectorAll('.ca-choices button')).find(b=>b.innerText.includes('CRM-000037')).innerText`);await click(unchanged);await until(has('Verified customer information'),'selected unchanged customer');
  await ask('Investigate wrong roaming bill charges.');await click('BA-000037 · POSTPAID');await until(has('Recorded current charges'),'unchanged disputed charge');assert.match(await text(),/does not close a disputed charge/);assert.match(await text(),/40.00/);
  await ask('Find customer Rahul Das.');await click('Rahul Das · CRM-000001');await until(has('Verified customer information'),'selected order customer');
  await ask('Show order status.');await click('BA-000001 · POSTPAID');await until(has('Choose order'),'order choices');const held=await evaluate(`Array.from(document.querySelectorAll('.ca-choices button')).find(b=>b.innerText.includes('HELD'))?.innerText`);assert.ok(held);await click(held);await until(has('Fulfilment timeline'),'real timeline');assert.match(await text(),/HELD/);assert.match(await text(),/SKIPPED/);
  const timeline=await evaluate(`Array.from(document.querySelectorAll('.ca-investigation ol>li>strong')).map(e=>e.innerText)`);assert.match(timeline[0],/^VALIDATE/);assert.match(timeline.at(-1),/^ACTIVATE/);
  await click('Run rules diagnosis');await until(has('SIM_UNAVAILABLE'),'historical root cause');assert.match(await text(),/Verified/);assert.match(await text(),/resource support team/);
  await panelShot('ca-tasks9-10-order-desktop.png');
  await click('Run bounded AI diagnosis');await until(has('AI_ASSISTED · order revision'),'AI scoped diagnosis');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);await panelShot('ca-tasks9-10-order-390px.png');
  assert.equal(requests.filter(r=>r.method==='POST'&&/\/api\/(?:quotes|product-orders|order-transactions)/.test(new URL(r.url).pathname)).length,0);
  assert.equal(errors.length,0);await evaluate(`document.querySelector('#ca-message').focus()`);assert.equal(await evaluate('document.activeElement.id'), 'ca-message');
  await writeFile(fileURLToPath(new URL('./evidence/ca-tasks9-10-browser.json',import.meta.url)),JSON.stringify({status:'PASS',backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'SCRIPTED_TOOL_SELECTION_NOT_LIVE_MODEL_QUALITY',cases:['signed bill reconciliation and evidence','provisional AI label','hypothetical distinct from invoice','unchanged total disputed charge remains open','multiple order choice and actual timeline','verified historical SIM blocker/support suggestion','AI read-only diagnosis','zero quote/order POST','desktop/390px and keyboard focus'],runtimeExceptions:errors},null,2)+'\n');
  console.log('Tasks9/10 contextual billing/order browser checks passed.');
}finally{
 socket?.close();if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
