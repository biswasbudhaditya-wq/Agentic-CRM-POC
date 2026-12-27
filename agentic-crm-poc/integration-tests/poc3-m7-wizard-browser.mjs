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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m7_wizard_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'subscription-regression-poc3-m7-wizard-'));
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
  await send('Page.navigate', { url: origin + '/poc3/advisor' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
  assert.match(await evaluate('document.body.innerText'), /Select a customer and account first/);
  const selected = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000001')).json();
    let w=await (await fetch('/api/workspace')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    return w.account?.accountRef;
  })()`);
  assert.equal(selected, 'BA-000001');
  await send('Page.reload', { ignoreCache: true });
  await until(`document.querySelector('.p3-advisor-modes')?.innerText.includes('BA-000001')`, 'selected advisor scope');
  await evaluate(`document.querySelector('#p3-advisor-message').focus()`);
  await send('Input.insertText', { text: 'One postpaid line, 60 GB, basic OTT, gross budget 600 monthly.' });
  await evaluate(`document.querySelector('.p3-advisor-message button').click()`);
  await until(`document.querySelector('.p3-advisor-state')?.innerText.includes('INCONCLUSIVE')`, 'model-offline fallback');
  assert.match(await evaluate(`document.querySelector('.p3-advisor-state').innerText`), /manual fallback/i);
  await evaluate(`document.querySelector('.p3-commercial-fields input[placeholder="600.00"]').focus()`);
  await send('Input.insertText', { text: '600.00' });
  await evaluate(`{const el=document.querySelector('.p3-commercial-fields select');el.value='RECURRING';el.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await evaluate(`document.querySelector('.p3-commercial-lines input').focus()`);
  await send('Input.insertText', { text: '60' });
  await evaluate(`{const el=document.querySelector('.p3-commercial-lines select');el.value='BASIC';el.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await evaluate(`document.querySelector('.p3-commercial-form button[type=submit]').click()`);
  await until(`document.querySelector('.p3-advisor-state')?.innerText.includes('READY TO MATCH')`, 'confirmed needs');
  await evaluate(`document.querySelector('.p3-advisor-action').click()`);
  await until(`document.querySelector('.p3-commercial-candidate')?.innerText.includes('POST-499')`, 'Core recommendation');
  assert.match(await evaluate(`document.querySelector('.p3-commercial-candidate').innerText`), /₹588.82/);
  async function reviseBudget(value) {
    await evaluate(`{const el=document.querySelector('.p3-commercial-fields input[placeholder="600.00"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
      el.dispatchEvent(new Event('input',{bubbles:true}));}`);
  }
  await reviseBudget('500.00');
  await until(`!document.querySelector('.p3-commercial-candidate')`, 'stale candidate cleared');
  await evaluate(`document.querySelector('.p3-commercial-form button[type=submit]').click()`);
  await until(`document.querySelector('.p3-advisor-state')?.innerText.includes('READY TO MATCH')`, 'revised needs');
  await evaluate(`document.querySelector('.p3-advisor-action').click()`);
  await until(`document.querySelector('.p3-advisor-state')?.innerText.includes('NO MATCH')`, 'no-match result');
  assert.equal(await evaluate(`!!document.querySelector('.p3-commercial-candidate')`), false);
  await reviseBudget('600.00');
  await evaluate(`document.querySelector('.p3-commercial-form button[type=submit]').click()`);
  await until(`document.querySelector('.p3-advisor-state')?.innerText.includes('READY TO MATCH')`, 'restored needs');
  await evaluate(`document.querySelector('.p3-advisor-action').click()`);
  await until(`document.querySelector('.p3-commercial-candidate')?.innerText.includes('POST-499')`, 'restored recommendation');
  await evaluate(`document.querySelector('.p3-commercial-candidate button').click()`);
  await until(`document.querySelector('.p3-commercial-review')?.innerText.includes('₹647.82')`, 'exact price review');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-poc3-m7-advisor-desktop.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await screenshot('subscription-regression-poc3-m7-advisor-390px.png');
  await evaluate(`document.querySelector('.p3-commercial-review button').click()`);
  await until(`location.pathname.includes('/quotes/')`, 'draft quote route');
  await until(`document.querySelector('.p3-order-review')?.innerText.includes('₹647.82')`, 'saved quote details');
  assert.match(await evaluate('document.body.innerText'), /Products and services remain inactive until fulfilment/);
  console.log('P3-M7 wizard model outage, manual confirmation, Core advice, price review, quote, desktop and 390px passed.');
} finally {
  socket?.close();
  child.kill('SIGTERM');
  await once(child, 'exit').catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
