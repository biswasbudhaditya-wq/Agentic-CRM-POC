import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = process.env.CRM_TEST_UI_ORIGIN;
const db = process.env.CRM_TEST_DB;
const held = process.env.CRM_TEST_HELD_ORDER_ID;
assert.ok(origin?.startsWith('http://127.0.0.1:'));
assert.match(db ?? '', /^agentic_crm_poc3_m11_diagnostic_test_[a-z0-9_]+$/);
assert.match(held ?? '', /^[0-9a-f-]{36}$/);
const profile = await mkdtemp(join(tmpdir(), 'subscription-regression-poc3-m11-browser-'));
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
  async function until(expression, label, attempts = 300) {
    for (let n = 0; n < attempts; n++) { if (await evaluate(expression)) return; await wait(50); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(0,1800)')));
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
  const selected = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000001')).json();
    let w=await (await fetch('/api/workspace')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    return w.account.id;
  })()`);
  assert.equal(selected, 'a0000000-0000-4000-8002-000000000001');
  await send('Page.navigate', { url: origin + '/poc3/orders/' + held });
  await until(`document.querySelector('.p3-order-diagnosis-actions button')?.disabled === false`, 'diagnosis controls');
  assert.match(await evaluate(`document.querySelector('.p3-order-detail').innerText`), /SIM_UNAVAILABLE/);
  assert.equal(await evaluate(`{const b=document.querySelector('.p3-order-diagnosis-actions button');
    b.focus(); document.activeElement===b}`), true);

  // A transport failure must show an error without a manufactured diagnosis.
  await evaluate(`{window.__m11Fetch=window.fetch; window.fetch=async (...args)=>{
    if(String(args[0])==='/api/order-investigations') throw new TypeError('synthetic outage');
    return window.__m11Fetch(...args);
  };}`);
  await evaluate(`document.querySelector('.p3-order-diagnosis-actions button').click()`);
  await until(`document.querySelector('.p3-order-diagnosis [role=alert]')?.innerText.includes('Could not reach')`, 'transport error');
  assert.equal(await evaluate(`!!document.querySelector('.p3-order-diagnosis-result')`), false);
  await evaluate(`window.fetch=window.__m11Fetch`);

  // Delay one read to inspect explicit loading and duplicate-submit prevention.
  await evaluate(`{window.__m11Fetch=window.fetch; window.fetch=async (...args)=>{
    if(String(args[0])==='/api/order-investigations') await new Promise(r=>setTimeout(r,300));
    return window.__m11Fetch(...args);
  };}`);
  await evaluate(`document.querySelector('.p3-order-diagnosis-actions button').click()`);
  await until(`document.querySelector('.p3-order-diagnosis [role=status]')?.innerText.includes('Running rules')`, 'rules loading');
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.p3-order-diagnosis-actions button')).every(b=>b.disabled)`), true);
  await until(`document.querySelector('.p3-order-diagnosis-result')?.innerText.includes('EXPLAINED')`, 'rules diagnosis');
  await evaluate(`window.fetch=window.__m11Fetch`);
  let result = await evaluate(`document.querySelector('.p3-order-diagnosis-result').innerText`);
  assert.match(result, /DETERMINISTIC/);
  assert.match(result, /SIM UNAVAILABLE/);
  assert.match(result, /EVD-[0-9a-f-]{36}/);
  assert.match(result, /resource support team/);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-poc3-m11-rules-desktop.png');

  await evaluate(`document.querySelectorAll('.p3-order-diagnosis-actions button')[1].click()`);
  await until(`document.querySelector('.p3-order-diagnosis-result')?.innerText.includes('DETERMINISTIC FALLBACK')`, 'model-offline fallback');
  result = await evaluate(`document.querySelector('.p3-order-diagnosis-result').innerText`);
  assert.match(result, /SIM UNAVAILABLE/);
  assert.match(result, /AI result could not be verified/);
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.p3-order-diagnosis button')).some(b=>/Retry order|Cancel order|Activate/.test(b.innerText))`), false);

  const update = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql', ['-X', '-w', '-h', '127.0.0.1', '-d', db,
    '-v', 'ON_ERROR_STOP=1', '-qAtc', `BEGIN;
      ALTER TABLE product_orders DISABLE TRIGGER product_orders_seal_guard;
      UPDATE product_orders SET version=version+1 WHERE id='${held}';
      ALTER TABLE product_orders ENABLE TRIGGER product_orders_seal_guard; COMMIT;`], { encoding: 'utf8' });
  assert.equal(update.status, 0, update.stderr);
  await evaluate(`Array.from(document.querySelectorAll('.p3-order-diagnosis-result button')).find(b=>b.innerText.includes('Check diagnosis')).click()`);
  await until(`document.querySelector('.p3-order-diagnosis [role=status]')?.innerText.includes('stale')`, 'stale diagnosis');
  assert.equal(await evaluate(`!!document.querySelector('.p3-order-diagnosis-result')`), false);
  await screenshot('subscription-regression-poc3-m11-stale-desktop.png');
  await evaluate(`Array.from(document.querySelectorAll('.p3-order-diagnosis [role=status] button')).find(b=>b.innerText.includes('Restart')).click()`);
  await until(`document.querySelector('.p3-order-diagnosis-result')?.innerText.includes('DETERMINISTIC FALLBACK')`, 'restarted diagnosis');
  assert.equal(await evaluate(`!!document.querySelector('.p3-order-diagnosis [role=status] button')`), false);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-poc3-m11-fallback-390px.png');
  const switched = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000002')).json();
    const w=await (await fetch('/api/workspace')).json();
    let next=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await(await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    next=await(await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:next.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    return next.customer.customerRef;
  })()`);
  assert.equal(switched, 'CRM-000002');
  await send('Page.navigate', { url: origin + '/poc3/orders/' + held });
  await until(`document.querySelector('.p3-order [role=alert]')?.innerText.includes('not found')`, 'foreign-scope rejection');
  assert.equal(await evaluate(`!!document.querySelector('.p3-order-diagnosis-result')`), false);
  assert.equal(await evaluate(`document.body.innerText.includes('Refer the recorded resource issue')`), false);
  console.log('P3-M11 browser rules, outage, loading, fallback, stale restart, scope change, focus and responsive layout passed.');
} finally {
  socket?.close(); child.kill('SIGTERM'); await once(child, 'exit').catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
