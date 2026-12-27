import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3000';
const existingOrderId = process.env.CRM_M10_EXISTING_ORDER_ID;
assert.ok(existingOrderId || process.env.CRM_M10_LIVE_ORDER_CREATE === 'YES',
  'Set CRM_M10_EXISTING_ORDER_ID to inspect an order, or CRM_M10_LIVE_ORDER_CREATE=YES to create one.');
const profile = await mkdtemp(join(tmpdir(), 'poc3-m10-live-'));
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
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
  assert.ok(port, 'Chrome DevTools port did not open.');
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
  async function until(expression, label, attempts = 240) {
    for (let n = 0; n < attempts; n++) { if (await evaluate(expression)) return; await wait(50); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(0,1800)')));
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = join(tmpdir(), name);
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  await send('Network.enable'); await send('Page.enable');
  await send('Page.navigate', { url: origin + '/poc3/orders' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
  let orderId = existingOrderId;
  if (!existingOrderId) {
    const quote = await evaluate(`(async()=>{
    const checked=async response=>{const data=await response.json(); if(!response.ok) throw Error(response.status+' '+JSON.stringify(data)); return data};
    const search=await checked(await fetch('/api/manual/customers?customerRef=CRM-000001'));
    let w=await checked(await fetch('/api/workspace'));
    w=await checked(await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})}));
    const accounts=await checked(await fetch('/api/manual/customers/'+search.items[0].id+'/accounts'));
    w=await checked(await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})}));
    const needs={version:1,connectionType:'POSTPAID',budget:{amount:'600.00',basis:'RECURRING',hard:true},
      allowSharedData:false,guaranteedLineQuotaRequired:false,lines:[{lineKey:'L1',dataGb:{value:60,hard:true},
        ott:{value:'BASIC',hard:true}}]};
    const match=await checked(await fetch('/api/product-matches',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,needs})}));
    const saved=await checked(await fetch('/api/quotes',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,catalogRevision:match.catalogRevision,
        configuration:match.candidates[0].configuration,needsVersion:match.needsVersion})}));
    return saved.id;
  })()`);
  assert.match(quote, /^[0-9a-f-]{36}$/);
  console.log('Quote:', quote);
  await send('Page.navigate', { url: origin + '/poc3/quotes/' + quote });
  await until(`!!document.querySelector('.cws-order-approval input')`, 'exact quote acknowledgment');
  assert.equal(await evaluate(`document.querySelector('.p3-order-review button.p3-primary').disabled`),true);
  await evaluate(`document.querySelector('.cws-order-approval input').click()`);
  await until(`document.querySelector('.p3-order-review button.p3-primary')?.disabled === false`, 'reviewed quote');
  await evaluate(`document.querySelector('.p3-order-review button.p3-primary').click()`);
  await until(`location.pathname.includes('/orders/')`, 'order route', 400);
    orderId = await evaluate(`location.pathname.split('/').pop()`);
  } else {
    await evaluate(`(async()=>{
      const search=await (await fetch('/api/manual/customers?customerRef=CRM-000001')).json();
      let w=await (await fetch('/api/workspace')).json();
      w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
      const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
      await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})});
    })()`);
    await send('Page.navigate', { url: origin + '/poc3/orders/' + existingOrderId });
  }
  console.log('Order:', orderId);
  await until(`document.querySelector('.p3-order-detail')?.innerText.includes('Fulfilment timeline')`, 'timeline');
  for (let n = 0; n < 80; n++) {
    if ((await evaluate(`document.querySelector('.p3-order-detail')?.innerText`)).includes('COMPLETED')) break;
    await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.innerText.includes('Refresh'))?.click()`);
    await wait(250);
  }
  const text = await evaluate(`document.querySelector('.p3-order-detail')?.innerText`);
  assert.match(text, /COMPLETED/);
  assert.match(text, /SUCCEEDED/);
  assert.equal(await evaluate(`document.querySelector('.p3-catalog-alert[role=status]')?.innerText.includes('Fulfilment is pending') ?? false`), false);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('poc3-m10-live-completed-desktop.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('poc3-m10-live-completed-mobile.png');
  console.log('Order timeline:', text.slice(0, 1800));
  console.log('P3-M10 live order UI passed.');
} finally {
  socket?.close(); child.kill('SIGTERM'); await once(child, 'exit').catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
