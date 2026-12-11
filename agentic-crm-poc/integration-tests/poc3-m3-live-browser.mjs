import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const origin = process.env.CRM_TEST_UI_ORIGIN;
assert.ok(origin?.startsWith('http://127.0.0.1:'), 'Set CRM_TEST_UI_ORIGIN to the disposable runner URL.');
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'poc3-m3-live-'));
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
    throw new Error('Timed out waiting for ' + label);
  }
  async function screenshot(name) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  async function search(ref) {
    await evaluate(`document.querySelector('#p3-search-kind').value = 'customerRef';
      document.querySelector('#p3-search-kind').dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#p3-search-live').focus(); document.querySelector('#p3-search-live').select();`);
    await send('Input.insertText', { text: ref });
    await evaluate(`document.querySelector('.p3-live-search button[type=submit]').click()`);
    await until(`document.querySelector('.p3-results')?.innerText.includes(${JSON.stringify(ref)})`, 'search result ' + ref);
    await evaluate(`document.querySelector('.p3-result-row button').click()`);
    await until(`document.querySelector('.p3-context-bar')?.innerText.includes(${JSON.stringify(ref)})`, 'selected context ' + ref);
  }
  await send('Network.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: origin + '/poc3' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`, 'active session');
  assert.match(await evaluate(`document.querySelector('.p3-context-bar').innerText`), /Customer: None selected.*Account: None selected/s);
  await evaluate(`document.querySelectorAll('#p3-nav button')[1].click()`);
  await until(`!!document.querySelector('#p3-search-kind')`, 'customer search');
  await search('CRM-000001');
  await until(`!!document.querySelector('.p3-customer-overview')`, 'Customer 360');
  assert.match(await evaluate(`document.querySelector('.p3-context-bar').innerText`), /CRM-000001/);
  await screenshot('poc3-m3-live-customer.png');
  await evaluate(`document.querySelectorAll('#p3-nav button')[2].click()`);
  await until(`!!document.querySelector('.p3-account-list')`, 'account list');
  const firstAccount = await evaluate(`document.querySelector('.p3-account-row strong')?.innerText`);
  assert.match(firstAccount, /^BA-\d{6,}$/);
  const selectButton = await evaluate(`document.querySelector('.p3-account-row button')?.outerHTML`);
  assert.ok(selectButton, 'Account selection button is present.');
  await evaluate(`document.querySelector('.p3-account-row button').click()`);
  await until(`document.querySelector('.p3-context-bar')?.innerText.includes(${JSON.stringify(firstAccount)})`, 'selected account');
  console.log('Live customer/account selection:', 'CRM-000001', firstAccount);

  await evaluate(`document.querySelectorAll('#p3-nav button')[1].click()`);
  await until(`!!document.querySelector('#p3-search-kind')`, 'second customer search');
  await search('CRM-000002');
  await until(`!!document.querySelector('.p3-customer-overview')`, 'second Customer 360');
  const context = await evaluate(`document.querySelector('.p3-context-bar').innerText`);
  assert.match(context, /CRM-000002/);
  assert.doesNotMatch(context, /CRM-000001/);
  assert.doesNotMatch(context, new RegExp(firstAccount));
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await wait(100);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('poc3-m3-live-390px.png');
  console.log('Live second-customer scope reset and 390px layout: passed');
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
