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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_contextual_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-contextual-'));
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
  const click=async(label)=>evaluate(`Array.from(document.querySelectorAll('.p3-contextual button')).find(b=>b.innerText.trim()===${JSON.stringify(label)}).click()`);
  const type=async(value)=>evaluate(`(()=>{const e=document.querySelector('#ca-message');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const ask=async(value)=>{await type(value);await evaluate('document.querySelector(".p3-contextual form").requestSubmit()');};
  const ready=()=>until('!document.querySelector(".p3-contextual button[type=submit]")?.disabled','composer ready');
  async function capturePanel(name){
    const rect=await evaluate('(()=>{const r=document.querySelector(".p3-contextual").getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1};})()');
    const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:rect});
    await writeFile(fileURLToPath(new URL('./evidence/'+name,import.meta.url)),Buffer.from(shot.data,'base64'));
  }
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Page.navigate',{url:origin+'/poc3'});
  await until('!!document.querySelector("#ca-message") && !document.querySelector("#ca-message").disabled','active session');
  await ask('Customer Rahul Das wants a postpaid line, 35 GB, basic OTT, monthly budget ₹600.');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("Rahul Das · CRM-000001")','inline customer choices');
  assert.equal(await evaluate('fetch("/api/workspace").then(r=>r.json()).then(v=>v.customer)'),null);
  await click('Rahul Das · CRM-000001');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("BA-000001 · POSTPAID")','account choices');
  assert.match(await text(),/35 GB/);
  await click('Load more accounts');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("BA-920021")','account pagination');
  await click('BA-920021 · POSTPAID');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("Context ready")','scope prepared');
  let context=await evaluate('fetch("/api/workspace").then(r=>r.json())');
  assert.equal(context.customer.customerRef,'CRM-000001');assert.equal(context.account.accountRef,'BA-920021');
  const version=context.contextVersion;
  await ask('Show latest invoice.');
  await until('document.querySelector(".p3-contextual .ca-result")?.innerText.includes("Invoice query")','scope reuse');
  context=await evaluate('fetch("/api/workspace").then(r=>r.json())');assert.equal(context.contextVersion,version);
  assert.match(await text(),/Continue with the relevant workspace tool/);
  await capturePanel('ca-tasks-3-5-desktop.png');
  await ask('Refund this charge.');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("cannot refund")','write guard');
  await ask('Yes.');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("Choose one workflow")','clarification');
  await click('Product advice');
  await until('document.querySelector(".p3-contextual .ca-result")?.innerText.includes("Product advice")','capability choice');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
  await capturePanel('ca-tasks-3-5-390px.png');
  await evaluate('document.querySelector("#ca-message").focus()');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  // Empty Send is disabled, so keyboard moves to the legacy assistant summary.
  assert.equal(await evaluate('document.activeElement.tagName'), 'SUMMARY');
  await evaluate('document.querySelector(".p3-legacy-assistant").open=true');
  assert.equal(await evaluate('!!document.querySelector("#p3-assistant-input")'),true);
  await ask('Show invoice for CRM-000002.');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("Customer context differs")','scope conflict');
  await click('Keep current customer');
  await until('document.querySelector(".p3-contextual .ca-result")?.innerText.includes("Context ready")','explicit keep current');
  assert.equal((await evaluate('fetch("/api/workspace").then(r=>r.json())')).contextVersion,version);
  await evaluate('fetch("/api/manual/customers?customerRef=CRM-000002").then(r=>r.json())');
  await ask('Show latest invoice.');
  await until('document.querySelector(".p3-contextual")?.innerText.includes("No customer selected")','stale server scope refreshed');
  assert.equal(await evaluate('document.querySelectorAll(".p3-contextual .ca-result").length'),0);
  const savedOrder={contextVersion:version,quoteId:'60000000-0000-4000-8000-000000000001',quoteVersion:1,
    transactionId:'60000000-0000-4000-8000-000000000002',key:'60000000-0000-4000-8000-000000000003',
    customerId:'a0000000-0000-4000-8000-000000000001',accountId:'a0000000-0000-4000-8002-000000000001'};
  await evaluate(`sessionStorage.setItem('crm.pending-order',${JSON.stringify(JSON.stringify(savedOrder))})`);
  await ask('Yes.');
  await until('!!document.querySelector(".p3-contextual .ca-notice") && !!document.querySelector(".p3-contextual fieldset")','pending recovery guard');
  assert.equal(await evaluate('document.querySelector(".p3-contextual fieldset").disabled'),true);
  assert.deepEqual(await evaluate('JSON.parse(sessionStorage.getItem("crm.pending-order"))'),savedOrder);
  await evaluate('sessionStorage.removeItem("crm.pending-order")');
  assert.equal(errors.length,0);
  assert.equal(requests.filter(r=>r.method==='POST'&&/\/api\/(product-orders|quotes|manual\/drafts)/.test(r.url)).length,0);
  await writeFile(fileURLToPath(new URL('./evidence/ca-tasks-3-5-browser.json',import.meta.url)),JSON.stringify({status:'PASS',backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'OFFLINE',widths:[1280,390],runtimeExceptions:errors,businessSubmissionRequests:0,cases:['retained original request','explicit inline identity and account','account pagination','out-of-page selected account reuse','no redundant context change','forbidden action guard','explicit workflow choice','legacy customer composer retained','scope conflict/keep','stale scope refresh','mobile overflow','keyboard focus','pending order keys preserved and scope choices blocked']},null,2)+'\n');
  console.log('Contextual foundation real browser checks passed.');
}finally{
  socket?.close();
  if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}
  await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
