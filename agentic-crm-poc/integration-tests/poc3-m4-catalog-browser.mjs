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
if (!preview) assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_catalog_browser_test_[a-z0-9_]+$/);
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'poc3-m4-catalog-'));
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
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before opening DevTools.');
    await wait(50);
  }
  assert.ok(port, 'Chrome DevTools port did not open.');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  let catalogIntercept = 'off';
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Fetch.requestPaused') {
      const requestId = message.params.requestId;
      if (catalogIntercept === 'error') {
        void send('Fetch.fulfillRequest', { requestId, responseCode: 503,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
          body: Buffer.from(JSON.stringify({ code: 'CRM_UNAVAILABLE', message: 'Catalog temporarily unavailable.' })).toString('base64') });
      } else if (catalogIntercept === 'stale') {
        void send('Fetch.fulfillRequest', { requestId, responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
          body: Buffer.from(JSON.stringify({ catalogRevision: 'CAT-TEST-2', items: [], nextCursor: null })).toString('base64') });
      } else void send('Fetch.continueRequest', { requestId });
      return;
    }
    if (!message.id) return;
    const handler = pending.get(message.id);
    if (!handler) return;
    pending.delete(message.id);
    clearTimeout(handler.timer);
    if (message.error) handler.reject(new Error(message.error.message));
    else handler.resolve(message.result);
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
    const result = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.result.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function until(expression, label) {
    for (let n = 0; n < 200; n++) {
      if (await evaluate(expression)) return;
      await wait(50);
    }
    throw new Error('Timed out waiting for ' + label + ': ' +
      String(await evaluate(`document.body?.innerText.slice(0,1200)`)));
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  async function chooseLifecycle(value) {
    await evaluate(`{ const control=document.querySelector('.p3-catalog-filters select');
      control.value=${JSON.stringify(value)}; control.dispatchEvent(new Event('change',{bubbles:true})); }`);
  }
  await send('Network.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: origin + (preview ? '/poc3-catalog-preview' : '/poc3/catalog') });
  await until(`!!document.querySelector('.p3-catalog-card')`, 'catalog cards');
  if (!preview) {
    await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'demo session');
    assert.equal(await evaluate(`document.querySelector('.p3-catalog-revision')?.innerText`), 'CAT-DEMO-1');
  } else assert.match(await evaluate(`document.querySelector('.p3-catalog-preview')?.innerText`), /Layout preview/);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot(preview ? 'poc3-m4-catalog-preview-desktop.png' : 'poc3-m4-catalog-live-desktop.png');
  if (!preview) {
    await chooseLifecycle('ALL');
    await until(`!!document.querySelector('.p3-catalog-more')`, 'catalog next page');
    await evaluate(`document.querySelector('.p3-catalog-more').click()`);
    await until(`document.querySelectorAll('.p3-catalog-card').length === 21`, 'complete catalog pagination');
    assert.equal(await evaluate(`!!document.querySelector('.p3-catalog-more')`), false);
  }
  await chooseLifecycle('RETIRED');
  await until(`document.querySelector('.p3-catalog-card')?.innerText.includes('POST-OLD')`, 'retired offer');
  assert.equal(await evaluate(`document.querySelectorAll('.p3-catalog-card').length`), 1);
  await evaluate(`{ const control=document.querySelectorAll('.p3-catalog-filters select')[1];
    control.value='ADDON'; control.dispatchEvent(new Event('change',{bubbles:true})); }`);
  await until(`document.querySelector('.p3-catalog-status')?.innerText.includes('No offerings match')`, 'empty catalog state');
  await evaluate(`{ const control=document.querySelectorAll('.p3-catalog-filters select')[1];
    control.value=''; control.dispatchEvent(new Event('change',{bubbles:true})); }`);
  await until(`document.querySelector('.p3-catalog-card')?.innerText.includes('POST-OLD')`, 'restored retired offer');
  await evaluate(`document.querySelector('.p3-catalog-card button').click()`);
  await until(`document.querySelector('.p3-catalog-warning')?.innerText.includes('unavailable')`, 'historical detail');
  assert.match(await evaluate(`document.querySelector('.p3-catalog-detail').innerText`), /2026-12-01/);
  await evaluate(`document.querySelector('.p3-catalog-back').focus()`);
  assert.equal(await evaluate(`document.activeElement.classList.contains('p3-catalog-back')`), true);
  await evaluate(`document.querySelector('.p3-catalog-back').click()`);
  await until(`!!document.querySelector('.p3-catalog-filters')`, 'catalog filters');
  await chooseLifecycle('ACTIVE');
  await until(`document.querySelectorAll('.p3-catalog-card').length >= 2`, 'active offers');
  if (!preview) {
    await evaluate(`Array.from(document.querySelectorAll('.p3-catalog-card'))
      .find((card)=>card.innerText.includes('POST-499')).querySelector('button').click()`);
    await until(`document.querySelector('.p3-catalog-detail')?.innerText.includes('DATA10')`, 'compatible add-ons');
    assert.match(await evaluate(`document.querySelector('.p3-catalog-detail').innerText`), /₹499.00 net per month/);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot(preview ? 'poc3-m4-catalog-preview-390px.png' : 'poc3-m4-catalog-live-390px.png');
  if (!preview) {
    await evaluate(`document.querySelector('.p3-catalog-back').click()`);
    await until(`!!document.querySelector('.p3-catalog-filters')`, 'return to catalog filters');
    await send('Fetch.enable', { patterns: [{ urlPattern: origin + '/api/catalog/*', requestStage: 'Request' }] });
    catalogIntercept = 'error';
    await chooseLifecycle('ALL');
    await until(`document.querySelector('.p3-catalog-alert[role=alert]')?.innerText.includes('unavailable')`, 'catalog error state');
    catalogIntercept = 'stale';
    await evaluate(`document.querySelector('.p3-catalog-alert[role=alert] button').click()`);
    await until(`document.querySelector('.p3-catalog-alert[role=status]')?.innerText.includes('revision changed')`, 'catalog revision warning');
    await send('Fetch.disable');
  }
  console.log(preview ? 'Static catalog preview desktop/390px and keyboard focus passed.'
    : 'Live catalog desktop/390px, historical detail and compatibility passed.');
} finally {
  socket?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await exited; } finally { clearTimeout(force); }
  }
  for (let retry = 0; retry < 4; retry++) {
    try { await rm(profile, { recursive: true, force: true }); break; }
    catch (error) { if (retry === 3) throw error; await wait(100); }
  }
}
