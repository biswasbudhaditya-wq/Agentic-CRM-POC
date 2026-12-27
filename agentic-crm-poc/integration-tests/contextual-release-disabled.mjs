import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
const base=process.env.AGENT_TEST_BASE_URL,origin=process.env.CRM_UI_ORIGIN;
const session=await fetch(base+'/session',{method:'POST',headers:{Origin:origin}});assert.equal(session.status,200);const cookie=session.headers.get('set-cookie').split(';')[0];
async function call(p,b){const r=await fetch(base+p,{method:b?'POST':'GET',headers:{Origin:origin,Cookie:cookie,...(b?{'Content-Type':'application/json'}:{})},body:b?JSON.stringify(b):undefined,signal:AbortSignal.timeout(12000)});return {status:r.status,value:await r.json()};}
assert.equal((await call('/contextual-assistance/status')).value.enabled,false);assert.equal((await call('/workspace')).status,200);
const blocked=await call('/contextual-assistance/runs',{message:'Show latest invoice.',contextVersion:0,clientRequestId:randomUUID()});assert.equal(blocked.status,503);assert.equal(blocked.value.code,'CAPABILITY_DISABLED');
assert.equal((await call('/manual/customers?customerRef=CRM-000031')).status,200);const legacy=await call('/chat',{message:'Hello.'});assert.equal(legacy.status,503);assert.notEqual(legacy.value.code,'CAPABILITY_DISABLED','legacy model-offline behavior remains independent');
const html=await fetch(origin+'/poc3');assert.equal(html.status,200);
await writeFile(new URL('./evidence/ca-release-disabled.json',import.meta.url),JSON.stringify({status:'PASS',panelCase:'ROLLBACK-01',contextual:'DENIED_DISABLED',existingSessionWorkspaceManualReads:'AVAILABLE',legacyChat:'NORMAL_MODEL_OFFLINE_RESPONSE',trustedHandlers:'NOT_DISABLED_BY_FLAG',pendingSessionRestart:'LEGACY_LIMITATION_NOT_WAIVED'},null,2)+'\n');console.log('Contextual disabled/legacy compatibility passed.');
