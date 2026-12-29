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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_voice_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-voice-'));
const chrome = process.env.CRM_TEST_CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--disable-background-networking',
  '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required','--remote-debugging-port=0', '--window-size=1280,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let launchError; child.on('error', (error) => { launchError = error; });
let socket;
try {
  let port;
  for (let n = 0; n < 300; n++) {
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((data) => data.split('\n')[0], () => null);
    if (port) break;
    if (launchError) throw launchError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before DevTools opened.');
    await wait(100);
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
    const value = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture:true });
    if (value.exceptionDetails) throw new Error(value.result.description ?? value.exceptionDetails.text);
    return value.result.value;
  }
  async function until(expression, label) {
    for (let n = 0; n < 450; n++) { if (await evaluate(expression)) return; await wait(100); }
    throw new Error('Timed out waiting for ' + label + ': ' + String(await evaluate('document.querySelector(".p3-contextual")?.innerText')));
  }
  async function screenshot(name) {
    await evaluate('document.activeElement?.blur()');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + (process.env.CRM_TEST_EVIDENCE_PREFIX??'') + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  const errors=[], requests=[];
  socket.addEventListener('message',({data})=>{const event=JSON.parse(data);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);if(event.method==='Network.requestWillBeSent'){const r=event.params.request;requests.push({url:r.url,method:r.method});}});


  const has=t=>`document.querySelector('.p3-contextual')?.innerText.includes(${JSON.stringify(t)})`;
  async function click(label){await until(`Array.from(document.querySelectorAll('.p3-contextual button')).some(b=>(b.getAttribute('aria-label')??b.innerText.trim())===${JSON.stringify(label)}&&!b.disabled)`,'button '+label);await evaluate(`Array.from(document.querySelectorAll('.p3-contextual button')).find(b=>(b.getAttribute('aria-label')??b.innerText.trim())===${JSON.stringify(label)}).click()`);}
  async function checkMicInside(){assert.ok(await evaluate(`(()=>{const m=document.querySelector('.voice-mic'),t=document.querySelector('#ca-message'),a=m.getBoundingClientRect(),b=t.getBoundingClientRect();return m.type==='button'&&!m.innerText.trim()&&a.width>=44&&a.height>=44&&a.left>=b.left&&a.top>=b.top&&a.right<=b.right&&a.bottom<=b.bottom&&parseFloat(getComputedStyle(t).paddingBottom)>=a.height;})()`),'44px icon is inside textarea and text has reserved space');}
  const type=async(value,id='ca-message')=>evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const input=()=>evaluate('document.querySelector("#ca-message").value');
  const voicePosts=()=>requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/api/voice/transcriptions').length;
  const assistantPosts=()=>requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/api/contextual-assistance/runs').length;
  let capturedRecording=false;
  async function record(){await click('Start voice input');await until(has('Recording ·'),'real worklet recording');await checkMicInside();assert.equal(await evaluate("document.querySelector('.voice-mic').getAttribute('aria-pressed')"),'true');if(!capturedRecording){await screenshot('voice-microphone-recording.png');capturedRecording=true;}await wait(800);await click('Stop recording');await until('!!document.querySelector("#voice-transcript")','editable transcript');assert.ok(await evaluate("document.querySelector('.voice-mic').disabled"));}
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`window.__voiceTracks=[];if(navigator.mediaDevices){window.__realVoiceGetMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);window.__trackedVoiceGetMedia=async constraints=>{const stream=await window.__realVoiceGetMedia(constraints);window.__voiceTracks.push(...stream.getTracks());return stream;};navigator.mediaDevices.getUserMedia=window.__trackedVoiceGetMedia;}`});
  await send('Page.navigate',{url:origin+'/poc3'});await until('!!document.querySelector("#ca-message")&&!document.querySelector("#ca-message").disabled','active session');await until(`Array.from(document.querySelectorAll('button')).some(b=>b.getAttribute('aria-label')==='Start voice input'&&!b.disabled)`,'voice availability');
  await checkMicInside();await screenshot('voice-microphone-desktop.png');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await checkMicInside();assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));await screenshot('voice-microphone-390px.png');await send('Emulation.clearDeviceMetricsOverride');
  await type('Typed request retained.');
  await evaluate(`navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Denied','NotAllowedError'));document.querySelector('.voice-mic').focus()`);
  assert.ok(await evaluate("document.activeElement===document.querySelector('.voice-mic')"));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await until(has('permission was denied'),'keyboard microphone activation and denied permission');assert.equal(await input(),'Typed request retained.');assert.equal(voicePosts(),0);assert.equal(assistantPosts(),0);
  await evaluate(`navigator.mediaDevices.getUserMedia=constraints=>new Promise(resolve=>window.__grantLate=async()=>resolve(await window.__trackedVoiceGetMedia(constraints)))`);await click('Start voice input');await until(has('Waiting for microphone permission'),'pending permission');await click('Cancel voice input');await evaluate('window.__grantLate()');await wait(100);assert.ok(await evaluate('window.__voiceTracks.every(t=>t.readyState==="ended")'));
  await evaluate('navigator.mediaDevices.getUserMedia=window.__trackedVoiceGetMedia');
  await record();assert.equal(await input(),'Typed request retained.');assert.equal(await evaluate('document.querySelector("#voice-transcript").value'),'Find customer CRM-000031.');assert.equal(assistantPosts(),0);assert.ok(await evaluate('window.__voiceTracks.every(t=>t.readyState==="ended")'));assert.ok(await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.innerText==='Ask AI assistant').disabled`));
  await screenshot('voice-review-desktop.png');await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'));await screenshot('voice-review-390px.png');await send('Emulation.clearDeviceMetricsOverride');
  await type('Find customer CRM-000032.','voice-transcript');await click('Append transcript');await until(`!document.querySelector('#voice-transcript')`,'append applied');assert.equal(await input(),'Typed request retained.\nFind customer CRM-000032.');assert.equal(assistantPosts(),0);
  await record();await click('Replace typed request');await until(`!document.querySelector('#voice-transcript')`,'replace applied');assert.equal(await input(),'Find customer CRM-000031.');assert.equal(assistantPosts(),0);
  await click('Ask AI assistant');await until(has('Choose customer'),'explicit Ask reaches supported workflow');assert.equal(assistantPosts(),1);
  await type('Keep this typed text.');const beforeCancel=voicePosts();await click('Start voice input');await until(has('Recording ·'),'cancel recording');await click('Cancel voice input');await wait(100);assert.equal(voicePosts(),beforeCancel);assert.equal(await input(),'Keep this typed text.');assert.ok(await evaluate('window.__voiceTracks.every(t=>t.readyState==="ended")'));
  await click('Start voice input');await until(has('Recording ·'),'record before ASR cancel');await wait(800);await click('Stop recording');await until(has('Transcribing locally'),'transcribing');await wait(200);await click('Cancel transcription');await wait(1200);assert.equal(await input(),'Keep this typed text.');assert.equal(await evaluate('document.querySelector("#voice-transcript")'),null);
  await type('x'.repeat(3990));await record();await click('Append transcript');await until(has('nothing was replaced'),'combined text size');assert.equal((await input()).length,3990);assert.ok(await evaluate('!!document.querySelector("#voice-transcript")'));await click('Discard transcript');
  await type('Still typed.');await click('Start voice input');await until(has('Recording ·'),'auto-stop recording');await until('!!document.querySelector("#voice-transcript")','30-second automatic stop');assert.ok(await evaluate('window.__voiceTracks.every(t=>t.readyState==="ended")'));assert.equal(await input(),'Still typed.');await evaluate('window.dispatchEvent(new Event("pagehide"))');await until('!document.querySelector("#voice-transcript")','page hide discards review');assert.equal(await input(),'Still typed.');
  await record();await evaluate(`fetch('/api/manual/customers?customerRef=CRM-000031',{credentials:'same-origin'}).then(r=>{if(!r.ok)throw Error('scope setup failed');return r.json();})`);await click('Append transcript');await until(has('Transcript discarded'),'late cross-tab scope change');
  await until('document.querySelector("#ca-message").value===\'\'','changed scope clears active text under SNAG-008');assert.equal(await input(),'');
  assert.ok(await evaluate(`Array.from(document.querySelectorAll('.p3-contextual details')).some(d=>d.querySelector('summary')?.textContent.startsWith('Previous request')&&d.textContent.includes('Still typed.'))`),'previous typed request retained separately for explicit reuse');
  assert.equal(await evaluate('document.querySelector("#voice-transcript")'),null);
  assert.equal(assistantPosts(),1);assert.equal(requests.filter(r=>r.method==='POST'&&/\/api\/(quotes|product-orders|manual\/drafts)/.test(new URL(r.url).pathname)).length,0);assert.deepEqual(errors,[]);
  await writeFile(fileURLToPath(new URL('./evidence/'+(process.env.CRM_TEST_EVIDENCE_PREFIX??'')+'voice-browser.json',import.meta.url)),JSON.stringify({status:'PASS',capture:'REAL_AUDIOWORKLET_WITH_CHROME_SYNTHETIC_MICROPHONE',recognition:'SCRIPTED_ASR_NOT_ACCURACY_EVIDENCE',cases:['permission denied typed fallback','late permission cancellation stops tracks','actual worklet/resampling/WAV upload','stop releases tracks','editable review;no automatic Ask','append and explicit replace','only explicit Ask sends one request','record and transcription cancellation','4000character combined limit','real30second auto-stop','page hide discards transcript','fresh context check before insertion rejects cross-tab scope change','desktop/390px,keyboard controls','zero quote/order/draft POST'],voicePosts:voicePosts(),assistantPosts:assistantPosts(),runtimeExceptions:errors},null,2)+'\n');console.log('Voice capture/review/cleanup and explicit-send browser checks passed.');
} finally {
  if(socket)socket.close();
  if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');await Promise.race([exited,wait(5000)]);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}}
  await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
