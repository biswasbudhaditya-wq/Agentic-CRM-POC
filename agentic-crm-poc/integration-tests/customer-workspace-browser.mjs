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
assert.match(process.env.CRM_TEST_DB ?? '', /^agentic_crm_poc3_customer_workspace_test_[a-z0-9_]+$/);
const profile = await mkdtemp(join(tmpdir(), 'poc3-customer-workspace-'));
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
    await evaluate('document.activeElement?.blur()');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const path = fileURLToPath(new URL('./evidence/' + (process.env.CRM_TEST_EVIDENCE_PREFIX??'') + name, import.meta.url));
    await writeFile(path, Buffer.from(shot.data, 'base64'));
    console.log('Screenshot:', path);
  }
  const errors=[], requests=[];
  socket.addEventListener('message',({data})=>{const event=JSON.parse(data);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);if(event.method==='Network.requestWillBeSent'){const r=event.params.request;requests.push({url:r.url,method:r.method});}});
  const posts=()=>requests.filter(r=>r.method==='POST'&&new URL(r.url).pathname==='/api/workspace/selection').length;
  const button=(text)=>`Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()===${JSON.stringify(text)})`;
  async function click(text){await evaluate(button(text)+'.click()');}
  async function choose(selector,value){await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});const setter=Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set;setter.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el instanceof HTMLSelectElement?'change':'input',{bubbles:true}));})()`);}
  async function tab(key){await evaluate(`document.querySelector('#cws-tab-${key}').click()`);await until(`document.querySelector('#cws-tab-${key}')?.getAttribute('aria-selected')==='true'`,'tab '+key);}
  async function ready(){await until(`document.querySelector('#cws-account')&&!document.querySelector('#cws-account').disabled`,'scope ready');}
  async function account(ref){const id=await evaluate(`Array.from(document.querySelector('#cws-account').options).find(o=>o.textContent.includes('${ref}'))?.value`);assert.ok(id,ref+' offered');await choose('#cws-account',id);await ready();}
  async function context(){return await evaluate(`fetch('/api/workspace').then(r=>r.json())`);}
  async function selectCustomer(ref){
    if(await evaluate(`!!document.querySelector('.cws-header')`))await click('Change customer');
    await until(`document.querySelector('#p3-search-kind')!==null`,'customer search');
    await choose('#p3-search-kind','customerRef');await choose('#p3-search-live',ref);
    await evaluate(`document.querySelector('.p3-live-search').requestSubmit()`);
    await until(`document.querySelector('[aria-label="Customer results"]')?.innerText.includes('${ref}')`,'search result');
    await evaluate(`document.querySelector('[aria-label="Customer results"] .p3-text-action').click()`);
    await until(`document.querySelector('.cws-header')?.innerText.includes('${ref}')`,'verified customer header');await ready();
  }
  const canonical='/poc3/customers/CRM-000001';
  await send('Network.enable');await send('Page.enable');await send('Runtime.enable');
  await send('Page.navigate',{url:origin+'/poc3/customers'});
  await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`,'demo session');
  await selectCustomer('CRM-000001');
  assert.equal(await evaluate(`document.querySelectorAll('[role="tab"]').length`),5);
  assert.doesNotMatch(await evaluate(`document.querySelector('#cws-panel').innerText`),/later milestone|Not available yet/);
  assert.equal(await evaluate(`document.querySelector('#cws-account').value`),'');
  await tab('subscriptions');assert.match(await evaluate(`document.body.innerText`),/Choose a billing account/);
  await account('BA-000001');await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('POST-499')`,'real inventory');
  const start=await context(), selectionCount=posts();
  for(const key of ['accounts','orders','billing','customer','subscriptions'])await tab(key);
  assert.equal((await context()).contextVersion,start.contextVersion);
  assert.equal((await context()).account.id,start.account.id);assert.equal(posts(),selectionCount,'Tab changes reselected account.');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.cws-header')).backdropFilter`),'none');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.cws-header')).backgroundColor`),'rgb(255, 255, 255)');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-glass-theme')).backgroundImage`),'none');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.cws-header h1')).color`),'rgb(15, 23, 42)');
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
  const renderedColors=await evaluate(`(()=>{const css=e=>getComputedStyle(e),root=document.querySelector('.p3-live'),card=document.querySelector('.cws-header'),primary=document.querySelector('.cws-header .p3-primary')||document.querySelector('.p3-primary'),nav=document.querySelector('.p3-nav'),selected=nav.querySelector('.is-active');return {canvas:css(root).backgroundColor,card:css(card).backgroundColor,heading:css(card.querySelector('h1')).color,primary:css(primary).backgroundColor,primaryText:css(primary).color,navigation:css(nav).backgroundColor,selectedNav:css(selected).backgroundColor,selectedNavText:css(selected).color,body:css(root).color,muted:css(root).getPropertyValue('--crm-muted').trim()};})()`);
  assert.equal(renderedColors.canvas,'rgb(246, 248, 252)');assert.equal(renderedColors.primary,'rgb(37, 99, 235)');assert.equal(renderedColors.navigation,'rgb(15, 23, 42)');assert.equal(renderedColors.selectedNav,'rgb(37, 99, 235)');
  function luminance(color){const rgb=color.startsWith('#')?color.slice(1).match(/../g).map(x=>parseInt(x,16)):color.match(/[0-9.]+/g).slice(0,3).map(Number);return rgb.map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);}
  const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  for(const [label,ink,surface] of [['primary button',renderedColors.primaryText,renderedColors.primary],['selected navigation',renderedColors.selectedNavText,renderedColors.selectedNav],['body',renderedColors.body,renderedColors.card],['secondary text',renderedColors.muted,renderedColors.card]])assert.ok(contrast(ink,surface)>=4.5,label+' text contrast');
  await screenshot('customer-workspace-tasks-1-3-desktop.png');
  await tab('orders');
  await evaluate(`(()=>{window.__cwsFetch=window.fetch.bind(window);window.__cwsDelayed=0;window.fetch=async(...args)=>{const response=await window.__cwsFetch(...args);if(String(args[0]).includes('/accounts/a0000000-0000-4000-8002-000000000001/subscriptions')){window.__cwsDelayed++;const body=await response.text();await new Promise(resolve=>setTimeout(resolve,300));return new Response(body,{status:response.status,headers:response.headers});}return response;};})()`);
  await tab('subscriptions');await until(`window.__cwsDelayed>0`,'old-scope read in flight');
  await account('BA-900001');await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('POST-599')`,'new account read');
  await wait(500);assert.doesNotMatch(await evaluate(`document.querySelector('.p3-subscriptions').innerText`),/POST-499/);
  await evaluate(`window.fetch=window.__cwsFetch`);await account('BA-000001');
  await until(`document.querySelector('.p3-subscriptions')?.innerText.includes('POST-499')`,'original account refreshed');
  await evaluate(`Array.from(document.querySelectorAll('.p3-subscription-card')).find(el=>el.innerText.includes('POST-499')).querySelector('button').click()`);
  await until(`document.querySelector('.p3-subscription-detail')?.innerText.includes('554.60')`,'stored agreed prices');
  assert.match(await evaluate(`document.querySelector('.p3-subscription-detail').innerText`),/POST-399/);
  assert.match(await evaluate(`location.pathname`),/\/subscriptions\/[0-9a-f-]{36}$/);
  const detailPath=await evaluate(`location.pathname+location.search`);
  await click('Back to subscriptions');await until(`document.querySelector('.p3-subscription-card')!==null`,'subscription list');
  await evaluate(`history.back()`);await until(`document.querySelector('.p3-subscription-detail')?.innerText.includes('554.60')`,'Back restores detail');
  await evaluate(`history.forward()`);await until(`document.querySelector('.p3-subscription-card')!==null`,'Forward restores list');
  await send('Page.navigate',{url:origin+detailPath});await until(`document.querySelector('.p3-subscription-detail')?.innerText.includes('554.60')`,'direct scoped detail refresh');
  assert.equal((await context()).account.id,start.account.id);
  await tab('accounts');await ready();
  assert.equal(await evaluate(`Array.from(document.querySelector('#cws-account').options).some(o=>o.textContent.includes('BA-910021'))`),false);
  await evaluate(`document.querySelector('.cws-scope .p3-text-action').click()`);await ready();
  assert.equal(await evaluate(`Array.from(document.querySelector('#cws-account').options).some(o=>o.textContent.includes('BA-910021'))`),true);
  await account('BA-910021');assert.equal((await context()).account.type,'PREPAID');
  await send('Page.reload');await ready();assert.match(await evaluate(`document.querySelector('#cws-account').selectedOptions[0].textContent`),/BA-910021/);
  await account('BA-000001');
  await choose('#p3-account-type','PREPAID');
  const target=await evaluate(`Array.from(document.querySelector('#cws-account').options).find(o=>o.textContent.includes('BA-900001')).value`);
  await choose('#cws-account',target);await until(`document.querySelector('.cws-leave-dialog').open`,'unsaved guard');
  await click('Stay here');assert.equal((await context()).account.id,start.account.id);
  assert.equal(await evaluate(`document.querySelector('#p3-account-type').value`),'PREPAID');
  await choose('#cws-account',target);await until(`document.querySelector('.cws-leave-dialog').open`,'discard guard');
  await click('Discard and continue');await ready();assert.equal((await context()).account.accountRef,'BA-900001');
  assert.equal(await evaluate(`document.querySelector('#p3-account-type').value`),'POSTPAID');
  // Back is guarded without displaying the historical account's content first.
  await tab('subscriptions');await until(`document.querySelector('.p3-subscription-card')!==null`,'second-account list');
  await tab('accounts');await choose('#p3-account-type','PREPAID');
  await evaluate(`history.back()`);await until(`document.querySelector('.cws-leave-dialog').open`,'guarded Back');
  await click('Stay here');assert.equal(await evaluate(`document.querySelector('#cws-tab-accounts').getAttribute('aria-selected')`),'true');
  assert.equal(await evaluate(`document.querySelector('#p3-account-type').value`),'PREPAID');
  await evaluate(`history.back()`);await until(`document.querySelector('.cws-leave-dialog').open`,'guarded Back repeat');
  await click('Discard and continue');await until(`document.querySelector('#cws-tab-subscriptions')?.getAttribute('aria-selected')==='true'`,'confirmed Back');
  await tab('accounts');await account('BA-000001');
  await tab('orders');await until(`document.querySelector('.p3-order-list')?.innerText.includes('ORD-')`,'captured order');
  await evaluate(`document.querySelector('.p3-order-list button').click()`);
  await until(`document.querySelector('.p3-order-detail')?.innerText.includes('Fulfilment timeline')`,'order detail');
  assert.match(await evaluate(`document.querySelector('.p3-order-detail').innerText`),/ACKNOWLEDGED/);
  await click('Back to orders');
  // Navigation never selects a foreign customer/account merely from a URL.
  const selectedBefore=posts();
  await send('Page.navigate',{url:origin+canonical+'/subscriptions?account=BA-900001'});
  await until(`document.body.innerText.includes('This link is for BA-900001')`,'account intent guard');
  assert.equal(await evaluate(`document.querySelector('.p3-subscriptions')===null`),true);assert.equal(posts(),selectedBefore);
  await click('Use BA-900001');await ready();await until(`document.querySelector('.p3-subscription-card')!==null`,'explicit intended account');
  await send('Page.navigate',{url:origin+'/poc3/customers/CRM-000002/subscriptions?account=BA-000002'});
  await until(`document.body.innerText.includes('Select the customer for this workspace')`,'foreign customer link blocked');
  assert.equal(await evaluate(`document.querySelector('.cws-header')===null`),true);assert.equal((await context()).customer.customerRef,'CRM-000001');
  await send('Page.navigate',{url:origin+canonical});await ready();
  await selectCustomer('CRM-000031');await account('BA-000031');await tab('billing');
  await until(`document.querySelector('[aria-label="Finalized invoices"]')?.innerText.includes('P2-INV-01-202610')`,'real billing list');
  await evaluate(`document.querySelector('[aria-label="Finalized invoices"] .p3-order-list button').click()`);
  await until(`document.querySelector('[aria-label="Finalized invoices"]')?.innerText.includes('Signed invoice lines')`,'signed invoice detail');
  await click('Back to invoices');
  await evaluate(`document.querySelector('[aria-label="Billing analysis"] form').requestSubmit()`);
  await until(`document.querySelector('.p3-billing-result')?.innerText.includes('Bill change reconciled')`,'rules comparison');
  assert.match(await evaluate(`document.querySelector('.p3-billing-result').innerText`),/120.00/);
  await selectCustomer('CRM-000001');await account('BA-000001');await tab('accounts');
  await click('Review account');await click('Confirm account creation');
  await until(`document.querySelector('.p3-live-success')?.innerText.includes('Billing account created')`,'explicit existing account creation');await ready();
  assert.equal((await context()).account.accountRef,'BA-000001');
  await tab('subscriptions');await until(`document.querySelector('.p3-subscription-card')!==null`,'list after account create');
  const versionBeforeKeyboard=(await context()).contextVersion;
  await evaluate(`document.querySelector('#cws-tab-subscriptions').focus()`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  assert.equal(await evaluate(`document.activeElement.id`),'cws-tab-orders');
  assert.equal(await evaluate(`document.querySelector('#cws-tab-subscriptions').getAttribute('aria-selected')`),'true');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await until(`document.querySelector('#cws-tab-orders').getAttribute('aria-selected')==='true'`,'keyboard activation');
  assert.equal((await context()).contextVersion,versionBeforeKeyboard);
  await tab('subscriptions');await until(`document.querySelector('.p3-subscription-card')!==null`,'responsive list');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await wait(100);
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
  await screenshot('customer-workspace-tasks-1-3-390px.png');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.cws-header')).backdropFilter`),'none');
  await send('Emulation.setEmulatedMedia',{features:[]});
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await evaluate(`document.documentElement.style.zoom='2'`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,'200% CSS zoom overflow');
  await evaluate(`document.documentElement.style.zoom=''`);
  for(const path of ['/poc3','/poc3/customers','/poc3/customers/new','/poc3/catalog','/poc3/match','/poc3/advisor','/poc3/resources','/poc3/analytics']) {
    await send('Page.navigate',{url:origin+path});
    await until(`document.querySelector('.p3-preview-note')?.innerText.includes('Demo CSR session active')`,'global cobalt '+path);
    assert.equal(await evaluate(`!!document.querySelector('.p3-live.p3-cobalt-theme')`),true,path);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-page-heading h1')).color`),'rgb(15, 23, 42)',path);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-live')).backgroundImage`),'none',path);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-card')).backdropFilter`),'none',path);
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,path);
    if(path==='/poc3') {
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-side-card p:not(.p3-eyebrow)')).color`),'rgb(23, 32, 51)');
      await screenshot('poc3-glass-home-desktop.png');
    }
    if(path==='/poc3/customers/new')await screenshot('poc3-glass-registration-desktop.png');
    if(path==='/poc3/catalog') {
      await until(`document.querySelector('.p3-catalog-card')!==null`,'catalog offers');
      await screenshot('poc3-glass-catalog-desktop.png');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
      await screenshot('poc3-glass-catalog-390px.png');
      await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    }
    if(path==='/poc3/resources')assert.equal(await evaluate(`getComputedStyle(document.querySelector('.p3-resource-filter select')).color`),'rgb(23, 32, 51)');
  }
  await send('Page.navigate',{url:origin+'/poc3/subscriptions'});await until(`document.querySelector('.p3-subscription-card')!==null`,'legacy subscription URL');
  await send('Network.clearBrowserCookies');await tab('billing');
  await until(`document.body.innerText.includes('CRM session unavailable')`,'expired session');
  assert.equal(await evaluate(`document.querySelector('.cws-header')===null`),true);
  assert.equal(await evaluate(`document.querySelector('.p3-subscription-card')===null`),true);
  assert.deepEqual(errors,[]);
  await writeFile(new URL('./evidence/'+(process.env.CRM_TEST_EVIDENCE_PREFIX??'')+'customer-workspace-verification.json',import.meta.url),JSON.stringify({
    result:'PASS',scope:'CUSTOMER_WORKSPACE_COBALT_THEME',renderedColors,runtimeExceptions:errors,backend:'REAL_DISPOSABLE_CORE_GATEWAY_POSTGRES',model:'OFFLINE',
    cases:['five customer tabs','no redundant selection POST or context change on tabs','real subscription detail/agreed prices',
      'delayed stale read suppressed after scope switch','shared account pagination','out-of-page selected account on refresh','guarded account change','guarded Back Stay/Discard',
      'order list/detail','direct-link scope guard','real billing invoice/rules','explicit account creation reused','keyboard manual activation',
      '390px','200% CSS zoom (native browser zoom not claimed)','reduced transparency','cobalt/navy/white theme across all eight global PoC 3 pages','rendered primary/nav/body/muted text contrast','legacy URL','expired-session clearing'],
    pending:['owner end-phase acceptance','independent human review'],
  },null,2)+'\n');
  console.log('Customer workspace tasks 1-3 browser checks passed.');
} finally {
  socket?.close();
  if(child.pid&&child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await exited;}finally{clearTimeout(force);}}
  await rm(profile,{recursive:true,force:true});
}
