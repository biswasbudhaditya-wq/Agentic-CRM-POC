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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_contextual_release_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-contextual-release-'));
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
  await ask('Find customer CRM-000031.');await until(`Array.from(document.querySelectorAll('.ca-choices button')).some(b=>b.innerText.includes('CRM-000031')&&!b.disabled)`,'customer choices');const label=await evaluate(`Array.from(document.querySelectorAll('.ca-choices button')).find(b=>b.innerText.includes('CRM-000031')).innerText`);await click(label);await until(has('Verified customer information'),'selected customer');
  await ask('Show latest invoice and suggest a cheaper plan.');await click('BA-000031 · POSTPAID');await until(has('Linked request progress'),'linked progress');await until('!!document.querySelector(".ca-needs")','inline review');assert.match(await text(),/720.00/);assert.match(await text(),/<img src=x/);assert.equal(await evaluate('window.__caInjected===1'),false);assert.equal(await evaluate('document.querySelectorAll(".p3-contextual img").length'),0);
  const missing=await evaluate(`({budget:document.querySelector('.ca-needs label:has(input[inputmode="decimal"]) input')?.value,data:[...document.querySelectorAll('.ca-needs input')].filter(e=>e.inputMode==='decimal').map(e=>e.value)})`);assert.ok(missing.data.every(v=>v===''),'invoice total must not prefill needs');
  function set(selector,value){return evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);}
  await set('.ca-needs input[inputmode="decimal"]','600.00');
  await evaluate(`(()=>{const es=[...document.querySelectorAll('.ca-needs input[inputmode="decimal"]')];const e=es[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'35');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await evaluate(`(()=>{const es=[...document.querySelectorAll('.ca-needs select')];for(const [i,v]of [[1,'RECURRING'],[3,'BASIC']]){const e=es[i];Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('change',{bubbles:true}));}})()`);
  await evaluate(`document.querySelector('.ca-review-approval input').click()`);await click('Confirm needs and find plans');await until(has('588.82'),'actual match');assert.match(await text(),/720.00/);assert.equal(await evaluate('location.pathname'),'/poc3');
  await panelShot('ca-release-linked-desktop.png');
  await ask('Show the other plan.');await until(has('Read an offered alternative'),'alternative choice');const option=await evaluate(`document.querySelector('.ca-choices fieldset button')?.innerText`);await click(option);await until(has('Requested alternative:'),'verified alternative');
  await ask('Make it ₹500');await until(`Array.from(document.querySelectorAll('.ca-needs input')).some(e=>e.value==='500.00')`,'budget correction');assert.doesNotMatch(await text(),/588.82/);assert.match(await text(),/720.00/);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);await panelShot('ca-release-linked-390px.png');
  await ask('Show that charge.');await until(has('Read recorded charge'),'charge choice');const charge=await evaluate(`Array.from(document.querySelectorAll('.ca-choices fieldset button')).find(b=>b.innerText.includes('120.00'))?.innerText`);await click(charge);await until(has('Exact recorded line after invoice revalidation'),'revalidated charge');
  assert.equal(requests.filter(r=>r.method==='POST'&&/\/api\/(quotes|product-orders)/.test(new URL(r.url).pathname)).length,0);assert.equal(errors.length,0);
  await writeFile(fileURLToPath(new URL('./evidence/ca-release-browser.json',import.meta.url)),JSON.stringify({status:'PASS',backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'SCRIPTED_NOT_LIVE_MODEL_QUALITY',cases:['two-step retained invoice/product review','no inferred budget/data','single exact needs confirmation','other plan/version check','make it correction without retyping other needs','that charge re-read','zero quote/order POST','no Advisor navigation','desktop/390px'],runtimeExceptions:errors},null,2)+'\n');
  console.log('Contextual release linked/reference browser passed.');
}finally{
 socket?.close();if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
