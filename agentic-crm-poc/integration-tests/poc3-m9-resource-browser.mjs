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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_m9_resources_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-m9-resources-'));
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'],
{ stdio: 'ignore' });
let socket;
try {
  let port;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((value) => value.split('\n')[0], () => null);
    if (port) break;
    if (child.exitCode !== null) throw new Error('Chrome exited before DevTools opened.');
    await wait(50);
  }
  assert.ok(port);
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    const current = pending.get(message.id);
    if (!current) return;
    pending.delete(message.id);
    if (message.error) current.reject(new Error(message.error.message)); else current.resolve(message.result);
  });
  function send(method, params = {}) { return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  }); }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.result.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function until(expression) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (await evaluate(expression)) return;
      await wait(50);
    }
    throw new Error('Timed out: ' + expression + ' body=' + await evaluate('document.body.innerText.slice(0,1200)'));
  }
  await send('Page.enable');
  await send('Page.navigate', { url: origin + '/poc3/resources' });
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`);
  await until(`!!document.querySelector('[aria-label="Synthetic resource inventory"] li')`);
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Synthetic resource inventory"] li').length`), 16);
  assert.match(await evaluate('document.body.innerText'), /Fictional resource pool/);
  assert.match(await evaluate('document.body.innerText'), /4706267890/);
  assert.match(await evaluate('document.body.innerText'), /007143213367840/);
  assert.equal(await evaluate(`document.body.innerText.includes('••')`), false);
  assert.equal(await evaluate(`document.querySelector('[aria-label="Synthetic resource inventory"] button') === null`), true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  const desktop = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(fileURLToPath(new URL('./evidence/poc3-m9-resources-desktop.png', import.meta.url)),
    Buffer.from(desktop.data, 'base64'));
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  const mobile = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(fileURLToPath(new URL('./evidence/poc3-m9-resources-mobile.png', import.meta.url)),
    Buffer.from(mobile.data, 'base64'));
  console.log('P3-M9 read-only Resources UI passed at desktop and 390 px.');
} finally {
  socket?.close();
  child.kill('SIGTERM');
  if (child.exitCode === null) await once(child, 'exit');
  await rm(profile, { recursive: true, force: true });
}
