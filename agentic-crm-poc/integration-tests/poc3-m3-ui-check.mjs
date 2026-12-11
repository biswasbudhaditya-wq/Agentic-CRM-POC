import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = process.env.CRM_TEST_UI_ORIGIN ?? 'http://127.0.0.1:4173';
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'poc3-m3-ui-'));
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let launchError;
child.on('error', (error) => { launchError = error; });
let socket;
try {
  let port;
  for (let n = 0; n < 150; n++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((s) => s.split('\n')[0], () => null);
    if (port) break;
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before opening DevTools');
    await wait(50);
  }
  assert.ok(port, 'Chrome DevTools port did not open');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Fetch.requestPaused') {
      const path = new URL(message.params.request.url).pathname;
      const isApi = path.startsWith('/api/');
      if (!isApi) { void send('Fetch.continueRequest', { requestId: message.params.requestId }); return; }
      const status = path === '/api/chat' ? 503 : 200;
      const body = path === '/api/session' ? { status: 'ACTIVE' }
        : path === '/api/workspace' ? { contextVersion: 0, customer: null, account: null, draft: null,
          subscription: null, order: null, quote: null, allowedActions: [] }
        : { code: 'MODEL_UNAVAILABLE', message: 'The model is unavailable.' };
      void send('Fetch.fulfillRequest', { requestId: message.params.requestId, responseCode: status,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(body)).toString('base64') });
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
  async function until(expression, expected) {
    for (let n = 0; n < 150; n++) {
      if (await evaluate(expression)) return;
      await wait(50);
    }
    throw new Error('Timed out waiting for ' + expected);
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  await send('Network.enable');
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: origin + '/api/*', requestStage: 'Request' }] });
  await send('Page.navigate', { url: origin + '/poc3' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'active demo session');
  assert.match(await evaluate(`document.querySelector('.p3-context-bar').innerText`), /Customer: None selected.*Account: None selected/s);
  assert.equal(await evaluate(`!!document.querySelector('#p3-assistant-input') && !document.querySelector('#p3-assistant-input').disabled`), true);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('poc3-m3-desktop.png');

  await evaluate(`document.querySelector('#p3-assistant-input').focus()`);
  await send('Input.insertText', { text: 'Find a customer' });
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  assert.equal(await evaluate(`document.activeElement.textContent.trim()`), 'Ask assistant');
  assert.notEqual(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`), 'none');
  await evaluate(`document.activeElement.click()`);
  await until(`document.querySelector('.p3-assistant-error')?.innerText.includes('model is unavailable')`, 'model failure message');
  assert.equal(await evaluate(`!document.querySelector('.p3-hero-action').disabled`), true);
  console.log('Desktop context, assistant keyboard focus, model error and manual controls: passed');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-mobile-menu')).display !== 'none'`), true);
  await screenshot('poc3-m3-390px-closed.png');
  await evaluate(`document.querySelector('.p3-mobile-menu').click()`);
  assert.equal(await evaluate(`document.querySelector('.p3-mobile-menu').getAttribute('aria-expanded')`), 'true');
  await screenshot('poc3-m3-390px.png');
  console.log('390px layout and mobile navigation: passed');
} finally {
  socket?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await exited; } finally { clearTimeout(force); }
  }
  await rm(profile, { recursive: true, force: true });
}
