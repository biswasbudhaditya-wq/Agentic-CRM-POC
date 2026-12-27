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
const profile = await mkdtemp(join(tmpdir(), 'poc3-m14-analytics-'));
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
    const path = fileURLToPath(new URL('./evidence/' + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  const batch = 'edacf8b1-876c-4d12-87c7-d1b66bf37296';
  const button = (text) => `Array.from(document.querySelectorAll('button')).find(x=>x.innerText===${JSON.stringify(text)})`;
  const errors = [];
  socket.addEventListener('message', ({data}) => {const event=JSON.parse(data);if(event.method==='Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text);});
  await send('Network.enable'); await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', {url:origin+'/poc3/analytics'});
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`,'demo session');
  if (process.env.CRM_TEST_EVAL_EMPTY === '1') {
    await until(`document.body.innerText.includes('No evaluation batches have been imported')`,'empty archive');
    assert.equal(await evaluate(`document.querySelector('[aria-label="Measured metric cards"]')===null`),true);
    await screenshot('poc3-m14-analytics-empty.png');
  } else {
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('500 matching trials')`,'500 measured rows');
    assert.equal(await evaluate(`document.querySelector('#eval-batch').value`),batch);
    assert.match(await evaluate(`document.querySelector('[aria-label="Workflow comparison"]').innerText`),/99\/100/);
    assert.match(await evaluate(`document.querySelector('[aria-label="Workflow comparison"]').innerText`),/70\/75 raw · provisional · formal n=0/);
    assert.match(await evaluate(`document.querySelector('[aria-label="Measured metric cards"]').innerText`),/500\/500/);
    assert.match(await evaluate(`document.querySelector('[aria-label="Human and business measurements"]').innerText`),/Unavailable/);
    assert.match(await evaluate(`document.querySelector('[aria-label="Processing latency distribution"]').innerText`),/n=500/);
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
    assert.equal(await evaluate(`document.querySelector('nav [aria-current="page"]')?.innerText.includes('Analytics')`),true);
    await screenshot('poc3-m14-analytics-desktop.png');
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await wait(100);
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
    assert.equal(await evaluate(`document.querySelector('[aria-label="Workflow comparison table"]').scrollWidth>document.querySelector('[aria-label="Workflow comparison table"]').clientWidth`),true);
    await screenshot('poc3-m14-analytics-390px.png');
    await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    async function select(label,value) {
      await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify('[aria-label="'+label+'"]')});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    }
    await select('Evaluation workflow','BILLING');await select('Evaluation assigned mode','AGENTIC');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('75 matching trials')`,'billing AI filter');
    assert.equal(await evaluate(`document.querySelectorAll('[aria-label="Workflow comparison"] tbody tr').length`),1);
    assert.match(await evaluate(`document.querySelector('[aria-label="Workflow comparison"]').innerText`),/Formal quality unavailable/);
    await select('Evaluation scenario','BIL-14');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('5 matching trials')`,'priority scenario');
    assert.match(await evaluate(`document.querySelector('[aria-label="Evaluation trials"]').innerText`),/INCORRECT/);
    await evaluate(button('Clear filters')+'.click()');
    await select('Evaluation actual mode','MANUAL_FALLBACK');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('1 matching trials')`,'manual fallback');
    assert.match(await evaluate(`document.querySelector('[aria-label="Evaluation trials"]').innerText`),/MODEL_UNAVAILABLE/);
    const trialButton = await evaluate(`document.querySelector('[id^="trial-"]').id`);
    await evaluate(`document.getElementById(${JSON.stringify(trialButton)}).focus()`);
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
    await until(`document.querySelector('[aria-label="Sanitized trial trace"]')!==null`,'keyboard trace');
    assert.equal(await evaluate(`document.activeElement?.tagName==='H2'`),true);
    assert.match(await evaluate(`document.querySelector('[aria-label="Sanitized trial trace"]').innerText`),/ModelUnavailable/);
    await screenshot('poc3-m14-analytics-trace.png');
    await evaluate(button('Close trace')+'.click()');
    assert.equal(await evaluate(`document.activeElement.id`),trialButton);
    await select('Evaluation outcome','TIMEOUT');
    await until(`document.body.innerText.includes('No scored trials match these filters')`,'zero results');
    assert.match(await evaluate(`document.querySelector('[aria-label="Processing latency distribution"]').innerText`),/unavailable/);
    await evaluate(button('Clear filters')+'.click()');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('500 matching trials')`,'clear filters');
    const firstTrial=await evaluate(`document.querySelector('[id^="trial-"]').id`);
    await evaluate(button('Next trials')+'.click()');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('page 2')`,'pagination');
    assert.notEqual(await evaluate(`document.querySelector('[id^="trial-"]').id`),firstTrial);
    await evaluate(button('Previous trials')+'.click()');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('page 1')`,'previous page');
    // Delay one successful response after fetch completes, then change selection.
    await evaluate(`(()=>{const original=window.fetch.bind(window);window.__evalFetch=original;window.fetch=async(...args)=>{const r=await original(...args);if(String(args[0]).includes('/evaluations/${batch}?')&&String(args[0]).includes('workflow=ORDER')){await new Promise(resolve=>setTimeout(resolve,400));}return r;};})()`);
    await select('Evaluation workflow','ORDER');await wait(50);await select('Evaluation workflow','BILLING');
    await until(`document.querySelector('[aria-label="Workflow comparison"] tbody th')?.innerText.includes('Billing')`,'newer selection');
    await wait(600);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('[aria-label="Workflow comparison"] tbody th')).every(x=>x.innerText.includes('Billing'))`),true);
    await evaluate(`window.fetch=window.__evalFetch`);
    await evaluate(button('Clear filters')+'.click()');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('500 matching trials')`,'export full selection');
    const downloads=join(profile,'downloads');
    await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    for(const format of ['JSON','CSV']) {
      await evaluate(button('Export filtered '+format)+'.click()');
      let downloaded;
      for(let attempt=0;attempt<100;attempt++) {downloaded=await readFile(join(downloads,`evaluation-${batch}.${format.toLowerCase()}`),'utf8').catch(()=>null);if(downloaded)break;await wait(50);}
      assert.ok(downloaded,'Download missing: '+format);
      if(format==='JSON')assert.equal(JSON.parse(downloaded).trials.length,500);else assert.equal(downloaded.split('\r\n').filter(line=>line.startsWith('TRIAL,')).length,500);
    }
    await evaluate(`(()=>{const el=document.querySelector('#eval-batch');el.value='6032feda-df57-45f0-afe9-9344364532e5';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(`document.body.innerText.includes('This batch is unverified')&&document.body.innerText.includes('0 matching trials')`,'incomplete metadata');
    assert.equal(await evaluate(`document.querySelector('[aria-label="Workflow comparison"] meter')===null`),true);
    assert.match(await evaluate(`document.querySelector('[aria-label="Measured metric cards"]').innerText`),/Safety checks\s+Unavailable/);
    await screenshot('poc3-m14-analytics-incomplete.png');
    await evaluate(`(()=>{const original=window.fetch.bind(window);window.__evalFetch=original;window.fetch=(...args)=>String(args[0]).startsWith('/api/evaluations?')?Promise.resolve(new Response(JSON.stringify({message:'Archive unavailable test'}),{status:503,headers:{'Content-Type':'application/json'}})):original(...args);})()`);
    await evaluate(button('Refresh batches')+'.click()');
    await until(`document.body.innerText.includes('Archive unavailable test')`,'archive failure');
    assert.equal(await evaluate(`document.querySelector('[aria-label="Measured metric cards"]')===null`),true);
    await evaluate(`window.fetch=window.__evalFetch`);await evaluate(button('Refresh batches')+'.click()');
    await until(`document.querySelector('[aria-label="Evaluation trials"]')?.innerText.includes('500 matching trials')`,'archive retry');
    await send('Network.clearBrowserCookies');await evaluate(button('Refresh batches')+'.click()');
    await until(`document.body.innerText.includes('Open a demo session to read evaluation records')`,'expired session cleared results');
    assert.equal(await evaluate(`document.querySelector('[aria-label="Measured metric cards"]')===null`),true);
  }
  assert.deepEqual(errors,[]);
  await writeFile(new URL('./evidence/poc3-m14-browser-'+(process.env.CRM_TEST_EVAL_EMPTY==='1'?'empty-':'')+'verification-2026-12-16.json',import.meta.url),JSON.stringify({
    result:'PASS',mode:process.env.CRM_TEST_EVAL_EMPTY==='1'?'EMPTY':'MEASURED',runtimeExceptions:errors,
    cases:process.env.CRM_TEST_EVAL_EMPTY==='1'?['real empty archive']:['measured groups','provisional quality','missing human metrics','390px internal table scrolling',
      'keyboard trace and focus return','filtering','pagination','stale response','full filtered downloads','unverified batch','archive failure/retry','session expiry'],
  },null,2)+'\n');
  console.log('P3-M14 analytics browser verification passed.');
} finally {
  socket?.close();
  if(child.pid&&child.exitCode===null&&child.signalCode===null) {
    const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);
    try{await exited;}finally{clearTimeout(force);}
  }
  await rm(profile,{recursive:true,force:true});
}
