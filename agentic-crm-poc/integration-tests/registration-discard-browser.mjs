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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_registration_discard_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-registration-discard-'));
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
    for (let n = 0; n < 200; n++) { if (await evaluate(expression)) return; await wait(50); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(0,1200)')));
  }
  async function screenshot(name) {
    await evaluate('document.activeElement?.blur()');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + (process.env.CRM_TEST_EVIDENCE_PREFIX??'') + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  const requests=[],errors=[];
  socket.addEventListener('message',({data})=>{const e=JSON.parse(data);if(e.method==='Runtime.exceptionThrown')errors.push(e.params.exceptionDetails.text);if(e.method==='Network.requestWillBeSent')requests.push({url:e.params.request.url,method:e.params.request.method});});
  const has=text=>`document.body.innerText.includes(${JSON.stringify(text)})`;
  const button=(text,scope='document')=>`Array.from(${scope}.querySelectorAll('button')).find(b=>b.innerText.trim()===${JSON.stringify(text)})`;
  const click=async(text,scope='document')=>{await until(`!!${button(text,scope)}&&!${button(text,scope)}.disabled`,'enabled '+text);await evaluate(button(text,scope)+'.click()');};
  const type=async(id,value)=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(id)});Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const discardPosts=()=>requests.filter(r=>r.method==='POST'&&/\/api\/drafts\/[^/]+\/discard$/.test(new URL(r.url).pathname)).length;
  const workspace=()=>evaluate(`fetch('/api/workspace').then(r=>r.json())`);
  const registration=async(name)=>{await type('#ca-message','Register new customer. Details: '+JSON.stringify({fullName:name}));await click('Ask AI assistant');await until(`!!document.querySelector('.ca-registration input')`,'inline registration');};
  const modal="document.querySelector('dialog[open]')";
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Page.navigate',{url:origin+'/poc3'});await until(`!!document.querySelector('#ca-message')&&!document.querySelector('#ca-message').disabled`,'active session');
  await registration('Kaushik Chakraborty');
  assert.equal(await evaluate(`document.querySelector('.ca-registration input').value`),'Kaushik Chakraborty');
  await click('Discard registration');await until(`!!${modal}`,'discard confirmation');await click('Keep registration',modal);
  assert.equal(discardPosts(),0);assert.ok((await workspace()).draft);
  // After reload the UI has no local draft object, but the gateway still owns it. Discard must load/cancel that saved draft.
  await send('Page.reload');await until(`!!document.querySelector('#ca-message')&&!document.querySelector('#ca-message').disabled`,'reload before discard');
  await click('Customers');await click('New customer');await until(has('Enter customer details'),'manual view of saved registration');
  await click('Discard registration');await until(`!!${modal}`,'confirmation again');
  assert.ok(await evaluate(`${modal}.textContent.includes('Kaushik Chakraborty')`));
  await screenshot('discard-confirm-desktop.png');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));await screenshot('discard-confirm-390px.png');await send('Emulation.clearDeviceMetricsOverride');
  await click('Discard registration',modal);await until('!document.querySelector(".ca-registration")&&!document.querySelector("dialog[open]")','discarded form removed');
  assert.equal((await workspace()).draft,null);assert.equal(discardPosts(),1);
  await type('#ca-message','Find customer Priya Sen');await click('Ask AI assistant');await until(has('Choose customer'),'unrelated query');assert.equal(await evaluate('!!document.querySelector(".ca-registration")'),false);
  await send('Page.reload');await until(`!!document.querySelector('#ca-message')&&!document.querySelector('#ca-message').disabled`,'reload session');assert.equal((await workspace()).draft,null);assert.equal(await evaluate('!!document.querySelector(".ca-registration")'),false);
  await registration('Disposable recovery registration');
  // Lose a successful discard response, then retry the same version. No registration confirmation may be sent.
  await evaluate(`window.__originalDiscardFetch=window.fetch;let lost=false;window.fetch=async(...args)=>{const response=await window.__originalDiscardFetch(...args);if(!lost&&String(args[0]).endsWith('/discard')&&args[1]?.method==='POST'){lost=true;await response.json();throw new TypeError('Synthetic lost discard response');}return response;}`);
  await click('Discard registration');await until(`!!${modal}`,'recovery confirmation');await click('Discard registration',modal);await until(has('Discard could not be verified'),'uncertain discard');
  assert.ok(await evaluate(button('Keep registration',modal)+'.disabled'));assert.ok(await evaluate('!!document.querySelector(".ca-registration")'));
  await screenshot('discard-retry-desktop.png');
  await click('Discard registration',modal);await until('!document.querySelector(".ca-registration")&&!document.querySelector("dialog[open]")','same discard recovered');assert.equal((await workspace()).draft,null);assert.equal(discardPosts(),3);
  await evaluate('window.fetch=window.__originalDiscardFetch');
  // Unsaved manual form discard must not create or cancel a server draft.
  await click('Customers');await click('New customer');await until(has('Enter customer details'),'manual registration');
  await type('input[maxlength="120"]','Unsaved registration');await click('Discard registration');await until(`!!${modal}`,'unsaved confirmation');await click('Discard registration',modal);
  await until(has('Find a customer'),'returned to customers');assert.equal(discardPosts(),3);
  const pendingConfirmationFixture={draftId:crypto.randomUUID(),version:1,transactionId:crypto.randomUUID(),key:crypto.randomUUID()};
  await evaluate(`sessionStorage.setItem('crm.pending-confirmation',${JSON.stringify(JSON.stringify(pendingConfirmationFixture))})`);
  await send('Page.navigate',{url:origin+'/poc3/customers/new'});await until(has('Check the original transaction'),'pending confirmation recovery');
  assert.ok(await evaluate(button('Discard registration')+'.disabled'));
  assert.equal(requests.filter(r=>r.method==='POST'&&/\/api\/drafts\/[^/]+\/confirm$/.test(new URL(r.url).pathname)).length,0);
  assert.deepEqual(errors,[]);
  console.log('Registration discard browser passed: Keep/confirm, no resurfacing after another query/reload, lost-response retry, unsaved form, pending-confirmation guard, desktop/390px.');
} finally {
  socket?.close();
  if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}
  await rm(profile,{recursive:true,force:true});
}
