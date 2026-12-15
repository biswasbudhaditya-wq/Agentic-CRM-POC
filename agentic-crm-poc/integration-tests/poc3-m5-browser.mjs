import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = process.env.CRM_TEST_UI_ORIGIN ?? 'http://127.0.0.1:4173';
const preview = process.env.CRM_TEST_PREVIEW === '1';
assert.ok(origin.startsWith('http://127.0.0.1:'));
if (!preview) assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m5_browser_test_[a-z0-9_]+$/);
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'poc3-m5-quote-'));
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let launchError;
child.on('error', (error) => { launchError = error; });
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
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return;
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
    throw new Error('Timed out waiting for ' + label + ': ' +
      String(await evaluate('document.body?.innerText.slice(0,1300)')));
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  await send('Network.enable'); await send('Page.enable');
  await send('Page.navigate', { url: origin + (preview ? '/poc3-quote-preview' : '/poc3/match') });
  if (preview) {
    await until(`!!document.querySelector('.p3-commercial-form')`, 'quote form');
    assert.match(await evaluate(`document.body.innerText`), /Layout preview/);
    assert.match(await evaluate(`document.body.innerText`), /₹588.82/);
  } else {
    await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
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
    await until(`document.querySelector('.p3-commercial-form')?.innerText.includes('BA-000001')`, 'selected account');
    async function fill(selector, value) {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await send('Input.insertText', { text: value });
    }
    await fill('.p3-commercial-fields input[placeholder="600.00"]', '600.00');
    await evaluate(`{const el=document.querySelector('.p3-commercial-fields select'); el.value='RECURRING';
      el.dispatchEvent(new Event('change',{bubbles:true}));}`);
    await fill('.p3-commercial-lines input[placeholder="60"]', '60.00');
    await evaluate(`{const el=document.querySelector('.p3-commercial-lines select'); el.value='BASIC';
      el.dispatchEvent(new Event('change',{bubbles:true}));}`);
    await evaluate(`document.querySelector('.p3-commercial-form button[type=submit]').click()`);
    await until(`document.querySelector('.p3-commercial-candidate')?.innerText.includes('POST-499')`, 'POST-499 match');
    assert.match(await evaluate(`document.querySelector('.p3-commercial-candidate').innerText`), /₹588.82/);
    await evaluate(`document.querySelector('.p3-commercial-candidate button').click()`);
    await until(`document.querySelector('.p3-commercial-review')?.innerText.includes('₹647.82')`, 'price review');
    await evaluate(`document.querySelector('.p3-commercial-review button').focus()`);
    assert.equal(await evaluate(`document.activeElement.classList.contains('p3-primary')`), true);
  }
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot(preview ? 'poc3-m5-quote-preview-desktop.png' : 'poc3-m5-quote-live-desktop.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  await screenshot(preview ? 'poc3-m5-quote-preview-390px.png' : 'poc3-m5-quote-live-390px.png');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  if (!preview) {
    await evaluate(`document.querySelector('.p3-commercial-review button').click()`);
    await until(`document.querySelector('.p3-order-review')?.innerText.includes('QT-000002')`, 'saved quote');
    assert.match(await evaluate(`document.querySelector('.p3-order-review').innerText`), /₹647.82/);
  }
  console.log(preview ? 'M5 static quote preview desktop/390px passed.' :
    'M5 live match, quote review/save and desktop/390px passed.');
} finally {
  socket?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit'); child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await exited; } finally { clearTimeout(force); }
  }
  for (let retry = 0; retry < 4; retry++) {
    try { await rm(profile, { recursive: true, force: true }); break; }
    catch (error) { if (retry === 3) throw error; await wait(100); }
  }
}
