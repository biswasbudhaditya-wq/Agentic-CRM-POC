// Isolated static design check. Never starts Core, FastAPI, Vite or PostgreSQL.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
const root=fileURLToPath(new URL('../',import.meta.url));
const folder=join(root,'docs/poc3/design');
const allowed=new Map([['/','contextual-assistance-preview.html'],...['html','css','js'].map(ext=>['/contextual-assistance-preview.'+ext,'contextual-assistance-preview.'+ext])]);
const requests=[];
const server=createServer(async(req,res)=>{
  requests.push({method:req.method,path:req.url});
  const file=allowed.get(req.url);
  if(req.method!=='GET'||!file){res.writeHead(404);res.end();return;}
  const type=file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html';
  res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(await readFile(join(folder,file)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const profile=await mkdtemp(join(tmpdir(),'ca-design-'));
const chrome=process.env.CRM_TEST_CHROME_BIN??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const child=spawn(chrome,['--headless=new','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--window-size=1360,1000',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
let startupLog='';child.stderr.on('data',chunk=>{startupLog=(startupLog+chunk.toString()).slice(-3000);});
let launchError;child.on('error',e=>{launchError=e;});
let socket;let assertions=0;
const check=(condition,label)=>{assert.ok(condition,label);assertions++;};
try{
  let port;
  for(let i=0;i<300;i++){
    port=await readFile(join(profile,'DevToolsActivePort'),'utf8').then(s=>s.split('\n')[0],()=>null);
    if(port)break;if(launchError)throw launchError;if(child.exitCode!==null)throw Error('Chrome exited: '+startupLog);await wait(100);
  }
  assert.ok(port,'Chrome DevTools did not become ready: '+startupLog);
  const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await once(socket,'open');
  let seq=0;const pending=new Map();const errors=[];
  socket.addEventListener('message',({data})=>{const m=JSON.parse(data);if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},10000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.result.description);return r.result.value;};
  const scenario=async(name)=>evaluate(`document.querySelector('#scenario').value=${JSON.stringify(name)};document.querySelector('#scenario').dispatchEvent(new Event('change'));true`);
  const body=()=>evaluate('document.body.innerText');
  const click=async(label)=>evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.innerText===${JSON.stringify(label)}).click();true`);
  await send('Page.enable');await send('Runtime.enable');await send('Page.navigate',{url:origin});
  for(let i=0;i<100;i++){if(await evaluate('!!document.querySelector("#confirm-needs")'))break;await wait(50);}
  check(await evaluate('document.querySelector("#conversation").innerText.includes("35 GB")'),'need retained');
  check(await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.innerText==="Confirm needs and find plans").disabled'),'review required');
  await evaluate('document.querySelector("#confirm-needs").focus()');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  check(await evaluate('document.querySelector("#confirm-needs").checked'),'keyboard review control');
  await click('Confirm needs and find plans');check((await body()).includes('₹588.82 / month'),'illustrative product result');
  await scenario('needs');
  const desktop=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
  await writeFile(join(root,'integration-tests/evidence/ca-design-desktop.png'),Buffer.from(desktop.data,'base64'));
  const cases={customer:'Which Hindol?',account:'Choose a billing account',conflict:'This request names another customer',invoice:'₹590.00',billing:'PARTIAL',order:'SIM_UNAVAILABLE',nomatch:'No eligible match',offline:'Language model unavailable',expired:'Session expired',pending:'Order confirmation outcome still to verify',linked:'not assumed to be your future recurring budget'};
  for(const [name,text]of Object.entries(cases)){await scenario(name);check((await body()).includes(text),name);}
  check(await evaluate('!document.querySelector("#ask").disabled'),'normal composer enabled');
  await scenario('expired');check(await evaluate('document.querySelector("#ask").disabled'),'expired composer blocked');
  await scenario('account');await click('BA-000001 · Postpaid');check((await body()).includes('Review captured needs'),'inline account continues need');
  await scenario('customer');await click('Hindol Sen · CRM-000001');check((await body()).includes('35 GB'),'customer choice retains request');
  await scenario('offline');await click('Use deterministic matching');check((await body()).includes('MANUAL FALLBACK'),'fallback mode disclosed');
  await scenario('needs');
  await evaluate('document.querySelector("#message").value="<img src=x onerror=alert(1)>";document.querySelector("#composer").dispatchEvent(new Event("submit",{cancelable:true}));true');
  check(await evaluate('document.querySelectorAll("img").length===0 && document.querySelector("#conversation").innerText.includes("<img")'),'input displayed as text');
  await evaluate('document.querySelector("#message").focus()');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  check(await evaluate('document.activeElement.id==="ask"'),'keyboard composer flow');
  await click('Stop assistance');check((await body()).includes('No CRM order or pending transaction was cancelled'),'safe cancel explanation');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  for(const name of ['needs',...Object.keys(cases)]){await scenario(name);check(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'390px overflow '+name);}
  await scenario('needs');const narrow=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
  await writeFile(join(root,'integration-tests/evidence/ca-design-390px.png'),Buffer.from(narrow.data,'base64'));
  check(errors.length===0,'no JS exceptions');check(requests.every(r=>r.method==='GET'&&!r.path.startsWith('/api/')),'no API or write requests');
  await writeFile(join(root,'integration-tests/evidence/ca-design-browser-verification.json'),JSON.stringify({status:'PASS',assertions,scope:'STATIC_DESIGN_ONLY',scenarios:12,widths:[1360,390],requests,errors,businessCalls:0},null,2)+'\n');
  console.log('PASS:',assertions,'static browser assertions; desktop/390px screenshots.');
  await send('Browser.close');
}finally{
  socket?.close();
  if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await Promise.race([once(child,'exit'),wait(4000)]);}
  if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit');}
  await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
