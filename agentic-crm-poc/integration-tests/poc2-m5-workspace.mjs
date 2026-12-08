import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export const workspaceRegistration = {
  message: 'Prepare a registration draft for the M5 browser verification customer.',
  attributes: {
    fullName: 'M5 Browser Verification', mobile: '8085550196', identityRef: 'DEMO-M5BROWSER01',
    address: { line1: '10 Fixture Lane', city: 'Kolkata', countryCode: 'IN' },
  },
};

const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const startPath = '/api/billing-investigations';
const pendingKey = 'crm.pending-confirmation';

async function until(read, label, milliseconds = 10000) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    await wait(30);
  }
  throw new Error('Timed out waiting for ' + label);
}

async function withChrome(verify) {
  const profile = await mkdtemp(join(tmpdir(), 'crm-poc2-m5-chrome-'));
  const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0',
    '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let launchError;
  child.on('error', (error) => { launchError = error; });
  let socket;
  try {
    const port = await until(async () => {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw new Error('Chrome exited before its debugging endpoint opened.');
      return readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((file) => file.split('\n')[0], () => false);
    }, 'Chrome debugging port');
    const tabs = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) });
    socket = new WebSocket((await tabs.json()).find((tab) => tab.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    let id = 0;
    const pending = new Map();
    const listeners = new Map();
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (!message.id) return listeners.get(message.method)?.(message.params);
      const handler = pending.get(message.id);
      if (!handler) return;
      pending.delete(message.id);
      clearTimeout(handler.timer);
      if (message.error) handler.reject(new Error(message.error.message));
      else handler.resolve(message.result);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const call = ++id;
      const timer = setTimeout(() => { pending.delete(call); reject(new Error('Chrome command timed out: ' + method)); }, 10000);
      pending.set(call, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: call, method, params }));
    });
    await verify(send, (event, callback) => listeners.set(event, callback));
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
}

export async function verifyBillingWorkspace(origin, checkBeforeRegistration) {
  await withChrome(async (send, listen) => {
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.result.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    const exists = (selector) => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
    const text = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText`);
    const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const active = () => evaluate('document.activeElement?.id || document.activeElement?.textContent');
    const enterText = async (selector, value) => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); document.activeElement.select()`);
      await send('Input.insertText', { text: value });
    };
    const key = async (key, windowsVirtualKeyCode, modifiers = 0) => {
      const text = key === 'Enter' ? '\r' : undefined;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, text, unmodifiedText: text, windowsVirtualKeyCode, modifiers });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode, modifiers });
    };
    const waitText = (selector, expected) => until(async () => (await text(selector))?.includes(expected), expected);

    let deferred;
    let loseConfirmation = false;
    let forceAccounts = false;
    let mockedCustomer;
    let interceptedError;
    let originalConfirmation;
    const billingRequests = [];
    const accountChoices = ['BA-MOCK-1', 'BA-MOCK-2'].map((accountRef) => ({ id: randomUUID(), accountRef, status: 'ACTIVE' }));
    const response = (requestId, responseCode, body) => send('Fetch.fulfillRequest', {
      requestId, responseCode, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(JSON.stringify(body)).toString('base64'),
    });
    listen('Fetch.requestPaused', (event) => {
      void (async () => {
        const path = new URL(event.request.url).pathname;
        if (path.endsWith('/confirm') && loseConfirmation) {
          assert.equal(event.responseStatusCode, 201);
          originalConfirmation = JSON.parse(event.request.postData).transactionId;
          return response(event.requestId, 503, { message: 'The confirmation response was interrupted.' });
        }
        if (path.startsWith(startPath)) billingRequests.push({ path, body: JSON.parse(event.request.postData) });
        if (path === startPath && deferred) {
          deferred.requestId = event.requestId;
          return;
        }
        if (path.endsWith('/selection') && forceAccounts) {
          const body = billingRequests.at(-1).body;
          const runId = path.split('/').at(-2);
          const shared = { runId, correlationId: randomUUID(), comparison: null, findings: [], evidence: [] };
          if (body.kind === 'CUSTOMER') {
            mockedCustomer = { id: body.id, customerRef: 'CRM-000034', fullName: 'Demo customer', mobileMasked: '******0134' };
            return response(event.requestId, 200, { ...shared, version: 2, status: 'NEEDS_ACCOUNT', reason: 'ACCOUNT_SELECTION_REQUIRED',
              customer: mockedCustomer, account: null, choices: { kind: 'ACCOUNT', hasMore: false, items: accountChoices } });
          }
          assert.deepEqual(body, { kind: 'ACCOUNT', id: accountChoices[1].id, version: 2 });
          return response(event.requestId, 200, { ...shared, version: 3, status: 'INCONCLUSIVE', reason: 'MISSING_INVOICE',
            customer: mockedCustomer, account: accountChoices[1], choices: null });
        }
        return send('Fetch.continueRequest', { requestId: event.requestId });
      })().catch((error) => { interceptedError = error; });
    });
    await send('Network.enable');
    await send('Page.enable');
    await send('Fetch.enable', { patterns: [
      { urlPattern: `${origin}${startPath}*`, requestStage: 'Request' },
      { urlPattern: `${origin}/api/drafts/*/confirm`, requestStage: 'Response' },
    ] });
    await send('Page.navigate', { url: origin });
    await waitText('.chat-panel .connection-status', 'Session active');
    const mode = (name) => `.workspace-modes button:nth-child(${name === 'crm' ? 1 : 2})`;
    await key('Tab', 9);
    await key('Tab', 9);
    assert.equal(await active(), 'Billing investigation');
    assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineStyle'), 'solid');
    await key('Enter', 13);
    await until(() => exists('#billing-message'), 'billing mode');
    assert.equal(await evaluate('getComputedStyle(document.documentElement).backgroundColor'), 'rgb(226, 241, 252)');
    assert.deepEqual(await evaluate(`(() => { const style = getComputedStyle(document.querySelector('.billing-intake'));
      return [style.backgroundColor, style.color]; })()`), ['rgb(23, 54, 93)', 'rgb(255, 255, 255)']);

    const submit = async (message) => {
      await enterText('#billing-message', message);
      await click('.billing-form button[type=submit]');
    };
    const find = (ref) => submit(`Why did the bill change for ${ref}?`);
    const choose = (ref) => click(`.billing-result button[aria-label$="${ref}"]`);
    const resultText = '#billing-result-heading';
    await enterText('#billing-message', 'Why did the bill change');
    await key('Enter', 13, 8); // Shift+Enter
    assert.equal(await evaluate('document.querySelector("#billing-message").value'), 'Why did the bill change\n');
    assert.equal(billingRequests.length, 0);
    await send('Input.insertText', { text: 'for CRM-000034?' });
    await key('Enter', 13);
    await waitText(resultText, 'Customer selection');
    assert.deepEqual(billingRequests.map(({ body }) => body.message), ['Why did the bill change\nfor CRM-000034?']);
    await until(async () => await active() === 'billing-result-heading', 'selection heading focus');
    assert.equal(await exists('.bill-periods'), false);
    await key('Tab', 9);
    assert.equal(await active(), 'Choose');
    await key('Enter', 13);
    await waitText(resultText, 'Increase explained');
    assert.match(await text('.billing-scope'), /BA-000034/);
    assert.match(await text('.bill-periods'), /₹600\.00[\s\S]*₹720\.00/);
    assert.match(await text('.billing-metrics'), /\+₹120\.00[\s\S]*₹120\.00[\s\S]*₹0\.00/);
    await evaluate('document.querySelector(".billing-source-links a").focus()');
    await key('Enter', 13);
    assert.match(await active(), /^billing-evidence-/);
    assert.equal(await evaluate('location.hash'), '');
    assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineColor'), 'rgb(226, 241, 252)');

    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.bill-periods')).gridTemplateColumns.split(' ').length`), 1);
    await send('Emulation.clearDeviceMetricsOverride');

    for (const [ref, heading] of [['CRM-000043', 'Partially explained'], ['CRM-000037', 'No bill increase'],
      ['CRM-000039', 'Investigation inconclusive']]) {
      await find(ref);
      await waitText(resultText, 'Customer selection');
      await choose(ref);
      await waitText(resultText, heading);
      if (ref === 'CRM-000043') {
        assert.equal((await text('.billing-result')).match(/Cause unverified/g).length, 2);
        assert.match(await text('.billing-metrics'), /Unexplained\n₹0\.00/);
      } else if (ref === 'CRM-000037') {
        assert.equal(await evaluate('document.querySelector(".billing-list").children.length'), 2);
        assert.doesNotMatch(await text('.billing-metrics'), /Unexplained|Explained/);
      } else {
        assert.match(await text('.billing-result'), /Two finalized monthly bills/);
        assert.equal(await exists('.bill-periods'), false);
      }
    }

    for (const [ref, invoiceRef] of [['CRM-000034', 'P2-INV-04-202610'], ['CRM-000039', 'P2-INV-09-202610'],
      ['CRM-000031', 'P2-INV-01-202610'], ['CRM-000008', null]]) {
      await submit(`What is the latest bill amount for ${ref}?`);
      await waitText(resultText, 'Customer selection');
      assert.equal(await exists('.bill-period'), false);
      await choose(ref);
      if (invoiceRef) {
        await waitText(resultText, 'Latest finalized bill');
        assert.equal(await text('.bill-period strong'), '₹720.00');
        assert.match(await text('.bill-period'), /1 Oct 2026.*31 Oct 2026/);
        assert.equal(await text('.bill-period .billing-reference'), invoiceRef);
      } else {
        await waitText('.billing-result', 'No finalized bill is available for this account.');
        assert.equal(await exists('.bill-period'), false);
      }
      assert.equal(await exists('.billing-metrics'), false);
      assert.equal(await exists('.billing-source-links'), false);
    }

    forceAccounts = true;
    await find('CRM-000034');
    await waitText(resultText, 'Customer selection');
    await choose('CRM-000034');
    await waitText(resultText, 'Account selection');
    assert.equal(await exists('.bill-periods'), false);
    await choose('BA-MOCK-2');
    await waitText('.billing-scope', 'BA-MOCK-2');
    forceAccounts = false;

    const count = billingRequests.length;
    deferred = {};
    await enterText('#billing-message', 'Why did the bill change for CRM-000034?');
    await evaluate('const form = document.querySelector(".billing-form"); form.requestSubmit(); form.requestSubmit();');
    await until(() => deferred.requestId, 'intercepted billing request');
    assert.equal(billingRequests.length, count + 1);
    await waitText('.billing-intake [role=status].workspace-notice', 'Starting investigation');
    await click('.billing-reset button');
    await send('Fetch.continueRequest', { requestId: deferred.requestId }).catch(() => {});
    deferred = null;
    await until(async () => await active() === 'billing-message', 'restart input focus');
    assert.equal(await exists(resultText), false);

    deferred = {};
    await find('CRM-000034');
    await until(() => deferred.requestId, 'interrupted request');
    await send('Fetch.failRequest', { requestId: deferred.requestId, errorReason: 'Failed' });
    deferred = null;
    await waitText('#billing-error-heading', 'Billing request interrupted');
    await click('.billing-alert button');
    assert.equal(await exists(resultText), false);

    await evaluate(`window.originalBillingTimeout = AbortSignal.timeout;
      AbortSignal.timeout = (duration) => {
        window.requestedBillingTimeout = duration;
        return window.originalBillingTimeout(duration === 35000 ? 250 : duration);
      };`);
    deferred = {};
    await find('CRM-000034');
    await until(() => deferred.requestId, 'billing request with a deadline');
    await waitText('.billing-alert', 'The billing request timed out.');
    assert.equal(await evaluate('window.requestedBillingTimeout'), 35000);
    await evaluate('AbortSignal.timeout = window.originalBillingTimeout');
    await send('Fetch.continueRequest', { requestId: deferred.requestId }).catch(() => {});
    deferred = null;
    await click('.billing-alert button');

    await send('Network.clearBrowserCookies');
    await find('CRM-000034');
    await waitText('#billing-error-heading', 'Billing session expired');
    await click('.billing-alert button');
    await waitText('.billing-intake .connection-status', 'Session active');
    assert.equal(await exists(resultText), false);
    checkBeforeRegistration();

    await click(mode('crm'));
    await enterText('#chat-message', 'Find CRM-000034');
    await click('.chat-form button[type=submit]');
    await waitText('#search-heading', 'Customer search');
    await click('#search-heading + .candidate-list button');
    await waitText('.workspace-records', 'Default billing account');
    await click(mode('billing'));
    await click('.billing-customer-option input');
    await submit('Why did this bill increase?');
    await waitText(resultText, 'Increase explained');
    assert.equal(billingRequests.at(-1).body.useSelectedCustomer, true);
    await click(mode('crm'));
    assert.equal(await exists('#customer-heading'), true);

    await enterText('#chat-message', workspaceRegistration.message);
    await click('.chat-form button[type=submit]');
    await waitText('#draft-heading', 'Registration draft');
    await click(mode('billing'));
    await click(mode('crm'));
    await waitText('#draft-heading', 'Registration draft');
    loseConfirmation = true;
    await evaluate(`[...document.querySelectorAll('.record-actions button')].find((button) => button.textContent === 'Confirm registration').click()`);
    await waitText('#recovery-heading', 'Confirmation unverified');
    await until(() => originalConfirmation, 'committed transaction after interrupted confirmation');
    const saved = await evaluate(`sessionStorage.getItem(${JSON.stringify(pendingKey)})`);
    assert.equal(JSON.parse(saved).transactionId, originalConfirmation);
    assert.deepEqual(Object.keys(JSON.parse(saved)).sort(), ['draftId', 'key', 'transactionId', 'version']);
    assert.equal(await evaluate(`document.querySelector('${mode('billing')}').disabled`), true);
    await send('Page.reload');
    await waitText('#recovery-heading', 'Confirmation unverified');
    await waitText('.chat-panel .connection-status', 'Session active');
    assert.equal(await evaluate(`sessionStorage.getItem(${JSON.stringify(pendingKey)})`), saved);
    assert.equal(await evaluate('sessionStorage.length'), 1);
    await click('#recovery-heading ~ .record-actions button');
    await waitText('#created-heading', 'Customer created');
    assert.equal(await evaluate('sessionStorage.length'), 0);
    assert.equal(await evaluate(`document.querySelector('${mode('billing')}').disabled`), false);
    if (interceptedError) throw interceptedError;

    const { product } = await send('Browser.getVersion');
    console.log(`${product}: billing workspace, keyboard and focus, 390px layout, evidence links, multiple accounts, interrupted requests, and PoC 1 confirmation recovery passed.`);
  });
}
