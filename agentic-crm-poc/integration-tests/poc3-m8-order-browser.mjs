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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m8_browser_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-m8-order-'));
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
  assert.ok(port, 'Chrome DevTools port did not open.');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0; const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const entry = pending.get(message.id);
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
    for (let n = 0; n < 240; n++) { if (await evaluate(expression)) return; await wait(50); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(0,1400)')));
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  await send('Network.enable'); await send('Page.enable');
  await send('Page.navigate', { url: origin + '/poc3/orders' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
  assert.match(await evaluate('document.body.innerText'), /Select the customer for this workspace/);
  const quote = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000001')).json();
    let w=await (await fetch('/api/workspace')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    const needs={version:1,connectionType:'POSTPAID',budget:{amount:'600.00',basis:'RECURRING',hard:true},
      allowSharedData:false,guaranteedLineQuotaRequired:false,lines:[{lineKey:'L1',dataGb:{value:60,hard:true},
        ott:{value:'BASIC',hard:true}}]};
    const match=await (await fetch('/api/product-matches',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,needs})})).json();
    const saved=await (await fetch('/api/quotes',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,catalogRevision:match.catalogRevision,
        configuration:match.candidates[0].configuration,needsVersion:match.needsVersion})})).json();
    return saved.id;
  })()`);
  assert.match(quote, /^[0-9a-f-]{36}$/);
  await send('Page.navigate', { url: origin + '/poc3/quotes/' + quote });
  await until(`!!document.querySelector('.cws-order-approval input')`, 'exact quote acknowledgment');
  assert.equal(await evaluate(`document.querySelector('.p3-order-review button.p3-primary').disabled`),true);
  await evaluate(`document.querySelector('.cws-order-approval input').click()`);
  await until(`document.querySelector('.p3-order-review button.p3-primary')?.disabled === false`, 'reviewed quote');
  assert.match(await evaluate(`document.querySelector('.p3-order-review').innerText`), /₹588.82/);
  assert.match(await evaluate(`document.querySelector('.p3-order-review').innerText`), /BA-000001/);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-m8-review-desktop.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-m8-review-390px.png');
  assert.equal(await evaluate(`{const button=document.querySelector('.p3-order-review button.p3-primary');
    button.focus(); document.activeElement===button}`), true);
  await evaluate(`{const original=window.fetch; window.fetch=async (...args)=>{
    const response=await original(...args);
    if(String(args[0]).includes('/api/product-orders/confirm')) throw new TypeError('simulated lost response');
    return response;
  };}`);
  await evaluate(`document.querySelector('.p3-order-review button.p3-primary').click()`);
  await until(`document.querySelector('.p3-order-recovery button')?.disabled === false`, 'saved uncertain transaction');
  assert.match(await evaluate(`document.querySelector('.p3-order-recovery').innerText`), /Check original transaction/);
  await evaluate(`document.querySelector('.p3-order-recovery button').click()`);
  await until(`location.pathname.includes('/orders/')`, 'order route');
  await until(`document.querySelector('.p3-order-detail')?.innerText.includes('Fulfilment timeline')`, 'order timeline');
  const detailText=await evaluate(`document.querySelector('.p3-order-detail').innerText`);
  assert.match(detailText, /ACKNOWLEDGED/);
  assert.match(detailText, /PENDING/);
  assert.match(detailText, /No product or service is active/);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-m8-status-390px.png');
  await send('Emulation.clearDeviceMetricsOverride');
  await send('Page.navigate', { url: origin + '/poc3/orders' });
  await until(`document.querySelector('.p3-order-list')?.innerText.includes('ORD-')`, 'order list');
  await screenshot('subscription-regression-m8-list-desktop.png');
  const expiringQuote = await evaluate(`(async()=>{
    const w=await (await fetch('/api/workspace')).json();
    const needs={version:2,connectionType:'POSTPAID',budget:{amount:'600.00',basis:'RECURRING',hard:true},
      allowSharedData:false,guaranteedLineQuotaRequired:false,lines:[{lineKey:'L1',dataGb:{value:60,hard:true},
        ott:{value:'BASIC',hard:true}}]};
    const match=await (await fetch('/api/product-matches',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,needs})})).json();
    const saved=await (await fetch('/api/quotes',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,catalogRevision:match.catalogRevision,
        configuration:match.candidates[0].configuration,needsVersion:match.needsVersion})})).json();
    return saved.id;
  })()`);
  assert.match(expiringQuote, /^[0-9a-f-]{36}$/);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "Date.now=()=>Date.parse('2099-01-01T00:00:00Z')" });
  await send('Page.navigate', { url: origin + '/poc3/quotes/' + expiringQuote });
  await until(`document.querySelector('.p3-order-review button.p3-primary')?.disabled === true`, 'expired quote disabled');
  assert.match(await evaluate(`document.querySelector('.p3-order-review').innerText`), /has expired/);
  console.log('P3-M8 browser quote review, lost-response recovery, order enquiry, expiry guard and responsive layouts passed.');
} finally {
  socket?.close();
  child.kill('SIGTERM');
  await once(child, 'exit').catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
