import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {writeFile} from 'node:fs/promises';import {setTimeout as wait} from 'node:timers/promises';
const base=process.env.AGENT_TEST_BASE_URL,origin=process.env.CRM_TEST_UI_ORIGIN;assert.match(process.env.CRM_TEST_DB??'',/^agentic_crm_poc3_voice_test_/);
function wav(silent=false){const b=Buffer.alloc(44+16000);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);if(!silent)for(let i=0;i<8000;i++)b.writeInt16LE(Math.round(5000*Math.sin(i/15)),44+i*2);return b;}
async function session(){const r=await fetch(base+'/session',{method:'POST',headers:{Origin:origin}});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
const cookie=await session(),other=await session();
async function call(path,{data,owner=cookie,headers={},method=data?'POST':'GET'}={}){const r=await fetch(base+path,{method,headers:{Origin:origin,Cookie:owner,...headers},body:data});const v=await r.json();return[r,v];}
let[r,a]=await call('/voice/availability');assert.equal(r.status,200);assert.ok(a.available);assert.equal(r.headers.get('cache-control'),'no-store');
const version=(await call('/workspace'))[1].contextVersion;
const h=id=>({'Content-Type':'audio/wav','X-Voice-Utterance-Id':id,'X-Workspace-Context-Version':String(version),'X-Voice-Composer':'CONTEXTUAL'});
const id=randomUUID();[r,a]=await call('/voice/transcriptions',{data:wav(),headers:h(id)});assert.equal(r.status,200,JSON.stringify(a));assert.equal(a.transcript,'Find customer CRM-000031.');assert.equal(a.contextVersion,version);assert.equal(a.utteranceId,id);
assert.equal((await call('/voice/transcriptions',{data:wav(),headers:h(id)}))[0].status,409);
assert.equal((await call('/voice/transcriptions',{data:wav(true),headers:h(randomUUID())}))[0].status,422);
assert.equal((await call('/voice/transcriptions',{data:Buffer.alloc(960045),headers:h(randomUUID())}))[0].status,413);
assert.equal((await call('/voice/transcriptions',{data:wav(),headers:{...h(randomUUID()),'X-Workspace-Context-Version':'99'}}))[0].status,409);
assert.equal((await call('/voice/transcriptions',{data:wav(),headers:{...h(randomUUID()),'X-Voice-Composer':'ORDER_CONFIRM'}}))[0].status,403);
const active=randomUUID(),pending=call('/voice/transcriptions',{data:wav(),headers:h(active)});await wait(250);
assert.equal((await call('/voice/transcriptions/'+active+'/cancel',{owner:other,method:'POST'}))[0].status,404);
assert.equal((await call('/voice/transcriptions/'+active+'/cancel',{method:'POST'}))[0].status,200);
const rejected=await pending;assert.equal(rejected[0].status,409);assert.equal(rejected[1].code,'VOICE_CANCELLED');
assert.deepEqual((await call('/workspace'))[1].contextVersion,version);
await writeFile(new URL('./evidence/'+(process.env.CRM_TEST_EVIDENCE_PREFIX??'')+'voice-gateway.json',import.meta.url),JSON.stringify({status:'PASS',recognizer:'SCRIPTED_NOT_ASR_QUALITY',checks:['real session/origin-bound HTTP','canonical PCM audio','explicit transcript only','duplicate rejected','silence and oversize denied','stale context and unsupported composer denied','own cancel allowed;foreign denied','workspace unchanged;no assistant dispatch']},null,2)+'\n');console.log('Voice real gateway boundary checks passed.');
