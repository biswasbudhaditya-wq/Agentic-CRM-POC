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
const profile = await mkdtemp(join(tmpdir(), 'poc3-m12-invoices-'));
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
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name.replace(/^poc3-m12-/, 'customer-workspace-m12-'), import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  await send('Network.enable'); await send('Page.enable');
  await send('Page.navigate', { url: origin + '/poc3/billing' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
  await until(`document.body.innerText.includes('Select the customer for this workspace')`, 'empty context guard');
  const selected = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000031')).json();
    let w=await (await fetch('/api/workspace')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    return w.account.accountRef;
  })()`);
  assert.equal(selected, 'BA-000031');
  await send('Page.navigate', { url: origin + '/poc3/billing' });
  await until(`document.querySelector('[aria-label="Finalized invoices"]')?.innerText.includes('P2-INV-01-202610')`, 'invoice list');
  let panel = await evaluate(`document.querySelector('[aria-label="Finalized invoices"]').innerText`);
  assert.match(panel, /P2-INV-01-202609/);
  assert.doesNotMatch(panel, /P2-INV-01-202611/);
  assert.match(panel, /Latest finalized bill/);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await evaluate(`document.querySelector('[aria-label="Finalized invoices"] .p3-order-list button').click()`);
  await until(`document.querySelector('[aria-label="Finalized invoices"]')?.innerText.includes('Signed invoice lines')`, 'invoice detail');
  panel = await evaluate(`document.querySelector('[aria-label="Finalized invoices"]').innerText`);
  assert.match(panel, /P2-INV-01-202610/);
  assert.match(panel, /Roaming usage/);
  await screenshot('poc3-m12-invoice-detail-desktop.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('poc3-m12-invoice-detail-390px.png');
  await evaluate(`document.querySelector('[aria-label="Billing analysis"] button[type="submit"]').focus()`);
  assert.equal(await evaluate(`document.activeElement?.innerText === 'Run rules comparison'`), true);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter',
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter',
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await until(`document.querySelector('.p3-billing-result')?.innerText.includes('Bill change reconciled')`, 'rules comparison');
  panel = await evaluate(`document.querySelector('[aria-label="Billing analysis"]').innerText`);
  assert.match(panel, /INR 120\.00/);
  assert.match(panel, /0 model calls/);
  assert.match(panel, /Verified evidence/);
  await evaluate(`(()=>{const element=document.querySelector('#billing-objective');element.value='CATEGORY';element.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(`document.querySelector('#billing-category') !== null`, 'category question');
  await evaluate(`document.querySelector('[aria-label="Billing analysis"] button[type="submit"]').click()`);
  await until(`document.querySelector('.p3-billing-result')?.innerText.includes('Roaming usage focus')`, 'targeted category');
  await evaluate(`(()=>{const element=document.querySelector('#billing-objective');element.value='HYPOTHETICAL_EXCLUSION';element.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await evaluate(`document.querySelector('[aria-label="Billing analysis"] button[type="submit"]').click()`);
  await until(`document.querySelector('.p3-billing-hypothetical')?.innerText.includes('INR 600.00')`, 'hypothetical');
  panel = await evaluate(`document.querySelector('.p3-billing-hypothetical').innerText`);
  assert.match(panel, /not an actual invoice/);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('poc3-m12-billing-analysis-390px.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await screenshot('poc3-m12-billing-analysis-desktop.png');
  const partialAccount = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000043')).json();
    let w=await (await fetch('/api/workspace')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    return w.account.accountRef;
  })()`);
  assert.equal(partialAccount, 'BA-000043');
  await send('Page.navigate', { url: origin + '/poc3/billing' });
  await until(`document.querySelector('[aria-label="Billing analysis"]')?.innerText.includes('BA-000043')`, 'partial account');
  await evaluate(`(()=>{const element=document.querySelector('#billing-objective');element.value='EVIDENCE_GAPS';element.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await evaluate(`document.querySelector('[aria-label="Billing analysis"] button[type="submit"]').click()`);
  await until(`document.querySelector('.p3-billing-result')?.innerText.includes('Some evidence remains unresolved')`, 'evidence gaps');
  panel = await evaluate(`document.querySelector('.p3-billing-result').innerText`);
  assert.match(panel, /Evidence gaps \(2\)/);
  assert.match(panel, /Unexplained\s+INR 0\.00/);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  const switched = await evaluate(`(async()=>{
    const search=await (await fetch('/api/manual/customers?customerRef=CRM-000001')).json();
    let w=await (await fetch('/api/workspace')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'CUSTOMER',id:search.items[0].id})})).json();
    const accounts=await (await fetch('/api/manual/customers/'+search.items[0].id+'/accounts')).json();
    w=await (await fetch('/api/workspace/selection',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contextVersion:w.contextVersion,kind:'ACCOUNT',id:accounts.items[0].id})})).json();
    return w.account.accountRef;
  })()`);
  assert.equal(switched, 'BA-000001');
  await send('Page.navigate', { url: origin + '/poc3/billing' });
  await until(`document.querySelector('[aria-label="Finalized invoices"]')?.innerText.includes('No finalized invoices')`, 'zero-invoice account');
  assert.equal(await evaluate(`document.body.innerText.includes('P2-INV-01-202610')`), false);
  assert.equal(await evaluate(`document.querySelector('.p3-billing-result') === null`), true);
  console.log('P3-M12 invoice and rules browser list/detail, targeted category, hypothetical, evidence gaps, scope switch and responsive layout passed.');
} finally {
  socket?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit'); child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await exited; } finally { clearTimeout(force); }
  }
  await rm(profile, { recursive: true, force: true });
}
