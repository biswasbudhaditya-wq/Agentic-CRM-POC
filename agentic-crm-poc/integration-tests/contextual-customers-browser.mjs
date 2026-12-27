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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_contextual_customers_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-contextual-customer-'));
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
  await ask('Find customer Rahul Das.');await until(has('Rahul Das · CRM-000001'),'customer choice');await click('Rahul Das · CRM-000001');
  await until(has('Verified customer information from Core CRM.'),'actual customer detail');
  assert.match(await text(),/Rahul Das/);
  await ask('Show billing accounts.');await until(has('BA-900001'),'account facts');
  await ask('Show subscriptions.');await until(has('BA-000001 · POSTPAID'),'select account');await click('BA-000001 · POSTPAID');
  await until(has('Subscription inventory'),'inventory read');
  const historicalRef=await evaluate(`(async()=>{const w=await fetch('/api/workspace').then(r=>r.json());const p=await fetch('/api/manual/customers/'+w.customer.id+'/accounts/'+w.account.id+'/subscriptions').then(r=>r.json());return p.items.find(s=>s.products.some(p=>p.status==='TERMINATED'))?.productRef;})()`);assert.ok(historicalRef);
  const subscription=await evaluate(`Array.from(document.querySelectorAll('.ca-choices button')).find(b=>b.innerText.startsWith(${JSON.stringify(historicalRef+' ·')}))?.innerText`);assert.ok(subscription);await click(subscription);
  await until(has('Agreed inventory products and price snapshots'),'subscription detail');
  assert.match(await text(),/POST-399/);assert.match(await text(),/TERMINATED/);
  const hard={fullName:'Hard Duplicate Fiction',mobile:'2025559930',identityRef:'DEMO-SEED000001',address:{line1:'20 Fictional Lane',city:'Example City',countryCode:'US',postalCode:'01234'}};
  await ask('Register a new customer. Details: '+JSON.stringify(hard));
  await until('!!document.querySelector(".ca-registration")','inline shared review');
  await until(has('An identity match blocks creation.'),'hard duplicate');
  assert.equal(await evaluate('Array.from(document.querySelectorAll(".ca-registration button")).find(b=>b.innerText==="Confirm registration").disabled'),true);
  const fresh={fullName:'Rahul Das',mobile:'2025559931',identityRef:'DEMO-CA6BROWSER',address:{line1:'21 Fictional Lane',city:'Example City',countryCode:'US',postalCode:'01234'}};
  await ask('Register a new customer. Details: '+JSON.stringify(fresh));
  await until(has('Prepare a separate new draft'),'old draft conflict');await click('Prepare a separate new draft');
  await until(has('Record distinct customer'),'possible duplicate');
  await click('View existing');await until('!Array.from(document.querySelectorAll(".ca-registration button")).find(b=>b.innerText==="Record distinct customer").disabled','candidate inspected');
  await click('Record distinct customer');await until('!Array.from(document.querySelectorAll(".ca-registration button")).find(b=>b.innerText==="Confirm registration").disabled','trusted ready after decision');
  await panelShot('ca-task6-registration-desktop.png');
  let paused;
  const capture=({data})=>{const event=JSON.parse(data);if(event.method==='Fetch.requestPaused')paused=event.params;};
  socket.addEventListener('message',capture);
  await send('Fetch.enable',{patterns:[{urlPattern:'*/api/drafts/*/confirm',requestStage:'Response'}]});
  await click('Confirm registration');
  for(let n=0;n<100&&!paused;n++)await wait(50);assert.ok(paused,'confirmation response intercepted after real backend completion');assert.equal(paused.responseStatusCode,201);
  const saved=await evaluate('sessionStorage.getItem("crm.pending-confirmation")');
  // Read the actual legacy key rather than invent a parallel recovery record.
  const savedEntries=await evaluate('Object.fromEntries(Object.entries(sessionStorage).filter(([k])=>k.includes("pending")||k.includes("confirmation")))');
  assert.ok(Object.keys(savedEntries).length);
  await send('Fetch.failRequest',{requestId:paused.requestId,errorReason:'ConnectionClosed'});await send('Fetch.disable');socket.removeEventListener('message',capture);
  await until(has('Check the original transaction'),'unknown outcome displayed');
  assert.deepEqual(await evaluate('Object.fromEntries(Object.entries(sessionStorage).filter(([k])=>k.includes("pending")||k.includes("confirmation")))'),savedEntries);
  assert.equal(await evaluate('document.querySelector("#ca-message").disabled'),true);
  await click('Check status');await until(has('Customer created'),'authoritative recovery result');
  await until('document.querySelector("#ca-message").value===""','completed registration prompt cleared');
  assert.equal(await evaluate('Object.keys(sessionStorage).filter(k=>k.includes("pending")||k.includes("confirmation")).length'),0);
  assert.equal(requests.filter(r=>r.method==='POST'&&/\/api\/drafts\/[^/]+\/confirm$/.test(new URL(r.url).pathname)).length,1,'no fresh confirmation on recovery');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
  await panelShot('ca-task6-registration-390px.png');
  await click('Close registration review');assert.equal(await evaluate('!!document.querySelector(".ca-registration")'),false);
  assert.equal(errors.length,0);
  await writeFile(fileURLToPath(new URL('./evidence/ca-task6-browser.json',import.meta.url)),JSON.stringify({status:'PASS',backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'SCRIPTED_EXTRACTION_ONLY',cases:['actual customer and account facts','actual scoped subscription list/detail','hard duplicate blocks confirm','active draft explicit conflict','possible duplicate candidate review','same existing trusted confirmation UI','lost success response','original transaction recovery without second submit','pending recovery keys preserved','desktop/390px overflow','explicit close'],confirmedCustomers:1,confirmationPosts:1,runtimeExceptions:errors},null,2)+'\n');
  console.log('Task6 contextual customer, duplicate review and lost-response recovery browser passed.');
}finally{
 socket?.close();if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
