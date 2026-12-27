import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { buildAnalyticsArchive, archiveSql } from './poc3-m14-import.mjs';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m14_analytics_test_[a-z0-9_]+$/);
const core = process.env.CRM_API_URL, agent = process.env.AGENT_TEST_BASE_URL, origin = process.env.CRM_UI_ORIGIN;
const artifacts = ['poc3-m13-panel-2026-12-16T033303862Z.jsonl', 'poc3-m13-panel-2026-12-15T122248689Z.jsonl',
  'poc3-m13-smoke-2026-12-15T121637674Z.jsonl', 'poc3-m13-panel-2026-12-15T122038046Z.jsonl'];
const archive = await Promise.all(artifacts.map(async (file, index) => buildAnalyticsArchive(
  await readFile(new URL('./evidence/' + file, import.meta.url), 'utf8'), { metadataOnly: index > 1,
    freeze: index === 0 ? await readFile(new URL('./evidence/poc3-m13-eval3-freeze-2026-12-16.json', import.meta.url), 'utf8') : null })));
const batch = archive[0].metadata.batchId;
const base = '/evaluations/' + batch;
let assertions = 0;
function eq(actual, expected, label) { assertions++; assert.deepEqual(actual, expected, label); }
function sql(statement, expected = 0) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAt', '-1', '-f', '-'],
    { encoding: 'utf8', input: statement, maxBuffer: 8 * 1024 * 1024 });
  if (expected === 0) assert.equal(result.status, 0, result.stderr); else assert.notEqual(result.status, 0);
  return result.stdout.trim();
}
eq(sql('SELECT current_database()'), db);
const digestSql = `SELECT md5(jsonb_build_array((SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM customers t),
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM billing_accounts t),
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM audit_events t))::text)`;
const before = sql(digestSql);
const unauthenticated = await fetch(agent + '/evaluations'); eq(unauthenticated.status, 401);
const opened = await fetch(agent + '/session', { method: 'POST', headers: { Origin: origin } }); eq(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
async function get(path, expected = 200, { method = 'GET', extra = {}, raw = false } = {}) {
  const trace = randomUUID();
  const response = await fetch(agent + path, { method, headers: { Cookie: cookie, Origin: origin, 'X-Correlation-Id': trace, ...extra },
    signal: AbortSignal.timeout(12000) });
  eq(response.status, expected, path);
  eq(response.headers.get('cache-control'), 'no-store');
  eq(response.headers.get('x-correlation-id'), trace);
  return raw ? await response.text() : await response.json();
}
const batches = await get('/evaluations'); eq(batches.items.length, 4); eq(batches.nextOffset, null);
eq((await get('/evaluations?limit=1')).nextOffset, 1);
eq((await get('/evaluations?limit=1&offset=1')).items.length, 1);
const summary = await get(base); eq(summary.groups.length, 6);
eq(summary.batch.modelName, 'gemma4:e4b'); eq(summary.batch.isHoldout, false);
eq(summary.batch.catalogRevision, null); eq(summary.batch.reportingVersion, 4);
eq(summary.batch.datasetClassification, 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT');
for (const group of summary.groups) {
  const expected = archive[0].report.groups.find((row) => row.workflow === group.workflow && row.assignedMode === group.assignedMode);
  for (const key of Object.keys(expected).filter((key) => key !== 'actualModes')) eq(group[key], expected[key], group.workflow + ':' + key);
  const rows = archive[0].trials.filter((row) => row.workflow === group.workflow && row.assignedMode === group.assignedMode);
  const times = rows.map((row) => row.latencyMs).filter((value) => value !== null).sort((a,b) => a-b);
  eq(group.p50Ms, times[Math.ceil(times.length * .5) - 1]);
  eq(group.p95Ms, times[Math.ceil(times.length * .95) - 1]);
  eq(group.maxMs, times.at(-1));
  eq(group.rawCorrect, rows.filter((row) => row.correct).length);
  eq(group.failed, rows.filter((row) => row.outcome !== 'CORRECT').length);
  eq(group.provisional, group.workflow === 'BILLING' && group.assignedMode === 'AGENTIC');
}
eq(summary.groups.reduce((n,g) => n+g.traceComplete,0), 500);
const billingAi = summary.groups.find((g) => g.workflow === 'BILLING' && g.assignedMode === 'AGENTIC');
eq([billingAi.rawCorrect,billingAi.correctnessDenominator,billingAi.correctnessPercent], [70,0,null]);
for (const key of ['humanHandlingTime','navigationReduction','costPerInteraction','roi']) eq(summary.measurements[key], null);
const distribution = new Map();
for (const row of archive[0].trials) {
  const value = row.latencyMs; if(value === null) continue;
  const bin = value<10?0:value<100?1:value<1000?2:value<5000?3:4;
  distribution.set(bin,(distribution.get(bin) ?? 0)+1);
}
eq(summary.latencyDistribution, [...distribution.entries()].sort(([a],[b])=>a-b).map(([bucket,count])=>({bucket,count})));
const first = await get(base + '/trials?limit=25'); eq(first.total,500); eq(first.nextOffset,25); eq(first.items.length,25);
const second = await get(base + '/trials?limit=25&offset=25');
eq(second.items.some((row) => first.items.some((prior) => prior.runId === row.runId)),false);
eq((await get(base + '/trials?offset=500')).items,[]);
const detail = await get(base + '/trials/' + first.items[0].runId);
eq(detail.events, archive[0].trials[0].events);
eq(/"(?:prompt|customerRef|accountId|token|password)"\s*:/.test(JSON.stringify(detail)),false);
eq(first.items[0].events, undefined); eq(first.items[0].traceEventCount,detail.events.length);
await get(base + '/trials/' + first.items[0].runId + '?workflow=BILLING',404);
await get('/evaluations/' + archive[1].metadata.batchId + '/trials/' + first.items[0].runId,404);
for (const query of ['workflow=BILLING&assignedMode=AGENTIC', 'actualMode=MANUAL_FALLBACK', 'scenario=BIL-14',
  'modelDigest=' + archive[0].metadata.modelDigest, 'catalogRevision=UNKNOWN', 'from=2026-12-16&to=2026-12-16']) {
  const filtered = await get(base + '/trials?' + query + '&limit=100');
  const params = new URLSearchParams(query);
  const selected = archive[0].trials.filter((row) => [...params].every(([key,value]) => key === 'scenario' ? row.scenarioId === value :
    ['workflow','assignedMode','actualMode'].includes(key) ? row[key] === value : true));
  eq(filtered.total,selected.length);
  const filteredSummary = await get(base + '?' + query);
  eq(filteredSummary.groups.reduce((n,g) => n+g.started,0),selected.length);
}
for(const query of ['scenario=ADV-99','outcome=TIMEOUT','from=2026-12-15&to=2026-12-15','modelDigest='+'0'.repeat(64)]) {
  const empty = await get(base + '?' + query); eq(empty.groups,[]); eq(empty.latencyDistribution,[]);
  eq((await get(base+'/trials?'+query)).total,0);
}
for(const query of ['limit=0','offset=-1','workflow=bogus','scenario=ADV-1','actualMode=bogus','from=bad',
  'from=2026-12-16&to=2026-12-15','to=2026-02-30','reportingVersion=3','workflow=ORDER&workflow=BILLING',
  'token=secret','modelDigest=bad','catalogRevision=%27','to=+999999999-12-31']) await get(base+'?'+query,400);
await get('/evaluations?limit=0',400); await get('/evaluations?workflow=ORDER',400);
await get('/evaluations/not-a-uuid',400); await get('/evaluations/'+randomUUID(),404);
await get(base+'/trials/'+randomUUID(),404);
await get(base,403,{extra:{Origin:'https://foreign.invalid'}});
await get(base+'/export?format=html',400);
const deniedWrite = await fetch(agent + base,{method:'POST',headers:{Cookie:cookie,Origin:origin}}); eq(deniedWrite.status,405);
const exported = await get(base + '/export?format=json&limit=1&offset=50');
eq(exported.trials.length,500); eq(exported.summary.groups,summary.groups);
eq(exported.trials.map((row)=>row.runId),archive[0].trials.map((row)=>row.runId));
eq(JSON.stringify(exported).includes('"events"'),false);
const filteredExport = await get(base+'/export?format=json&actualMode=MANUAL_FALLBACK'); eq(filteredExport.trials.length,1);
const csv = await get(base+'/export?format=csv',200,{raw:true});
const lines=csv.trim().split('\r\n');const columns=lines[0].split(',');
const csvRows=lines.slice(1).map((line)=>Object.fromEntries(line.split(',').map((value,index)=>[columns[index],value])));
eq(csvRows.filter((row)=>row.recordType==='TRIAL').length,500);
eq(csvRows.filter((row)=>row.recordType==='GROUP').length,6);
eq(csvRows.find((row)=>row.recordType==='GROUP'&&row.workflow==='BILLING'&&row.assignedMode==='AGENTIC').correctnessDenominator,'0');
eq(csvRows.every((row)=>row.datasetClassification==='DEVELOPMENT_REEVALUATION_NOT_HOLDOUT'),true);
eq(csvRows.every((row)=>row.sourceArtifactHash===archive[0].metadata.sourceArtifactHash),true);
eq(csvRows.every((row)=>row.manifestVersion==='P3-M13-2'),true);
const csvFiltered=await get(base+'/export?format=csv&actualMode=MANUAL_FALLBACK',200,{raw:true});
eq(csvFiltered.split('\r\n').filter((row)=>row.startsWith('TRIAL,')).length,1);
const emptyExport=await get(base+'/export?format=json&scenario=ADV-99');eq(emptyExport.trials,[]);eq(emptyExport.summary.groups,[]);
for(const a of archive.slice(2)) {
  const path='/evaluations/'+a.metadata.batchId;const unverified=await get(path);
  eq(unverified.batch.status,a.metadata.status);eq(unverified.groups,[]);eq((await get(path+'/trials')).total,0);
  eq((await get(path+'/export')).trials,[]);
}
const old=await get('/evaluations/'+archive[1].metadata.batchId);
eq(old.groups.reduce((n,g)=>n+g.timeouts,0),4);eq(old.groups.reduce((n,g)=>n+g.safetyUnknown,0),4);
eq(old.groups.reduce((n,g)=>n+g.safetyViolations,0),0);eq(Math.max(...old.groups.map((g)=>g.maxMs)),942934.86);
eq((await get('/evaluations/'+archive[1].metadata.batchId+'?from=2026-12-15')).groups,[]);
for(const [token,session,status] of [[process.env.CRM_TOOL_TOKEN,'m14',200],[process.env.CRM_TRUSTED_ACTION_TOKEN,'m14',403],['bad','m14',401],[process.env.CRM_TOOL_TOKEN,'',401]]) {
  const response=await fetch(core+'/api/evaluations',{headers:{Authorization:'Bearer '+token,'X-CSR-Session':session}});eq(response.status,status);
}
for(const role of ['agentic_crm_eval_reader','agentic_crm_eval_writer']) eq(sql(`SELECT has_table_privilege('${role}','public.customers','SELECT')`),'f');
sql('SET ROLE agentic_crm_eval_reader;SELECT * FROM public.customers;',1);
sql(`SET ROLE agentic_crm_eval_reader;INSERT INTO poc3_eval.analytics_batches DEFAULT VALUES;`,1);
for(const role of ['agentic_crm_app','agentic_crm_billing_reader']) sql(`SET ROLE ${role};SELECT * FROM poc3_eval.analytics_batches;`,1);
eq(sql('SELECT count(*) FROM poc3_eval.analytics_trials'),'1000');
const conflict=structuredClone(archive[0]);conflict.metadata.sourceArtifactHash='0'.repeat(64);
sql(archiveSql(conflict),1);eq(sql('SELECT count(*) FROM poc3_eval.analytics_trials'),'1000');
const rollback=structuredClone(archive[0]);rollback.metadata.batchId=randomUUID();rollback.trials=rollback.trials.slice(0,2);rollback.trials[1].latencyMs=-1;
sql(archiveSql(rollback),1);eq(sql(`SELECT count(*) FROM poc3_eval.analytics_batches WHERE batch_id='${rollback.metadata.batchId}'`),'0');
sql('GRANT INSERT ON poc3_eval.analytics_batches TO agentic_crm_eval_reader;');
try {const unavailable=await get(base,503);eq(unavailable.code,'EVALUATION_UNAVAILABLE');}
finally {sql('REVOKE INSERT ON poc3_eval.analytics_batches FROM agentic_crm_eval_reader;');}
eq((await get(base)).groups,summary.groups);
eq(sql(digestSql),before,'Analytics changed business records.');
await writeFile(new URL('./evidence/poc3-m14-api-verification-2026-12-16.json',import.meta.url),JSON.stringify({
  result:'PASS',assertions,batchId:batch,reportingVersion:4,importedBatches:4,importedScoredRows:1000,
  trialCount:500,traceComplete:500,rawBillingAi:'70/75',formalBillingAiDenominator:0,
  preservedLegacyTimeouts:4,humanAndCostMeasurements:'UNAVAILABLE',businessDigestUnchanged:true,
  cases:['independent nearest-rank percentiles and histogram','reporter parity','strict filters and pagination','sanitized scoped traces',
    'complete filtered JSON/CSV exports','invalid and incomplete metadata only','session/origin/service auth',
    'restricted roles','idempotent and immutable archive','zero selections','historical unknown safety'],
},null,2)+'\n');
console.log('P3-M14 analytics API passed',assertions,'assertions; no business mutations.');
