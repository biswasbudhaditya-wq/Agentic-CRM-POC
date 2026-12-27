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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m6_read_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-m6-subscriptions-'));
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'],
{ stdio: 'ignore' });
let launchError; child.on('error', (error) => { launchError = error; });
let socket;
try {
  let port;
  for (let n = 0; n < 150; n++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((value) => value.split('\n')[0], () => null);
    if (port) break;
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before DevTools opened.');
    await wait(50);
  }
  assert.ok(port, 'Chrome DevTools port did not open.');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((item) => item.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0; const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id); clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const call = ++id;
      const timer = setTimeout(() => { pending.delete(call); reject(new Error('Timed out: ' + method)); }, 10000);
      pending.set(call, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: call, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.result.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function until(expression, label) {
    for (let n = 0; n < 200; n++) { if (await evaluate(expression)) return; await wait(50); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.body?.innerText.slice(0,1600)')));
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  await send('Network.enable'); await send('Page.enable');
  await send('Page.navigate', { url: origin + '/poc3/customers' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
  const customer = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000001')).json();
    const current=await (await fetch('/api/workspace')).json();
    const selected=await (await fetch('/api/workspace/selection',{method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:current.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    await fetch('/api/manual/customers/'+search.items[0].id+'/accounts');
    return selected.customer.customerRef;
  })()`);
  assert.equal(customer, 'CRM-000001');
  await send('Page.navigate', { url: origin + '/poc3/customers/CRM-000001' });
  await until(`document.querySelector('#cws-account')?.innerText.includes('BA-900001') && !document.querySelector('#cws-account').disabled`, 'shared account header');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('customer-workspace-m6-overview-desktop.png');
  await evaluate(`(()=>{const el=document.querySelector('#cws-account');el.value=Array.from(el.options).find(o=>o.textContent.includes('BA-000001')).value;el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('#cws-account')&&!document.querySelector('#cws-account').disabled`, 'selected account');
  await evaluate(`document.querySelector('#cws-tab-subscriptions').click()`);
  await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('POST-499')`, 'account subscriptions');
  await evaluate(`Array.from(document.querySelectorAll('.p3-subscription-card')).find(
    el=>el.innerText.includes('POST-499')).querySelector('button').click()`);
  await until(`document.querySelector('.p3-subscription-detail')?.innerText.includes('₹554.60')`, 'agreed price detail');
  assert.match(await evaluate(`document.querySelector('.p3-subscription-detail').innerText`), /POST-399/);
  await screenshot('customer-workspace-m6-subscription-detail-desktop.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('customer-workspace-m6-subscription-detail-390px.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const familyCustomer = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000003')).json();
    const current=await (await fetch('/api/workspace')).json();
    const selected=await (await fetch('/api/workspace/selection',{method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:current.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    await fetch('/api/manual/customers/'+search.items[0].id+'/accounts');
    return selected.customer.customerRef;
  })()`);
  assert.equal(familyCustomer, 'CRM-000003');
  await send('Page.navigate', { url: origin + '/poc3/customers/CRM-000003' });
  await until(`document.querySelector('#cws-account')?.innerText.includes('BA-000003') && !document.querySelector('#cws-account').disabled`, 'family account header');
  await evaluate(`(()=>{const el=document.querySelector('#cws-account');el.value=Array.from(el.options).find(o=>o.textContent.includes('BA-000003')).value;el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('#cws-account')&&!document.querySelector('#cws-account').disabled`, 'family selected account');
  await evaluate(`document.querySelector('#cws-tab-subscriptions').click()`);
  await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('F899-P')`, 'family account subscriptions');
  assert.equal(await evaluate(`document.querySelectorAll('.p3-subscription-card').length`), 3);
  assert.equal(await evaluate(`document.querySelector('.p3-subscriptions')?.innerText.includes('POST-499')`), false);
  await evaluate(`Array.from(document.querySelectorAll('.p3-subscription-card')).find(
    el=>el.innerText.includes('F899-P')).querySelector('button').click()`);
  await until(`document.querySelector('.p3-subscription-detail')?.innerText.includes('₹1060.82')`, 'family agreed price');
  assert.match(await evaluate(`document.querySelector('.p3-subscription-detail').innerText`), /PRIMARY/);
  await screenshot('customer-workspace-m6-family-detail-desktop.png');
  console.log('P3-M6 live Customer 360 and subscription detail desktop/390px passed.');
} finally {
  socket?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit'); child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await exited; } finally { clearTimeout(force); }
  }
  for (let n = 0; n < 4; n++) {
    try { await rm(profile, { recursive: true, force: true }); break; }
    catch (error) { if (n === 3) throw error; await wait(100); }
  }
}
