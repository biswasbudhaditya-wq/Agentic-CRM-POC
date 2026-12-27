import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { evaluationMetadata, eventSequence, manifest, manifestHash, schedule, scoreTrial, sha256, summary, trialTraceComplete,
  validateEvents } from './poc3-m13-evaluator.mjs';
import { fetchJson } from './poc3-m13-timing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const origin = 'http://127.0.0.1:3000';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const quoteCustomer = 'a0000000-0000-4000-8000-000000000001';
const quoteAccount = 'a0000000-0000-4000-8002-000000000001';

function psql(db, statement, settings) {
  const result = spawnSync(settings.CRM_TEST_PSQL ?? 'psql', ['-X', '-w', '-h', '127.0.0.1',
    '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
  { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

const literal = (value) => value == null ? 'NULL' : "'" + String(value).replaceAll("'", "''") + "'";

async function storeEvaluation(db, settings, batchId, records, mode) {
  const fixtureHash = sha256(Buffer.concat(await Promise.all([
    'database/seed/seed_poc2_billing.sql', 'database/seed/seed_poc3_catalog.sql',
    'database/seed/seed_poc3_resources.sql'].map((path) => readFile(join(root, path))))));
  let modelDigest = null;
  if (mode !== 'smoke') {
    try {
      const response = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(3000) });
      modelDigest = (await response.json()).models.find((item) => item.name === 'gemma4:e4b')?.digest ?? null;
    } catch { /* Readiness failure remains visible as missing model digest. */ }
  }
  const statements = [
    'SET ROLE agentic_crm_eval_writer;',
    `INSERT INTO poc3_eval.evaluation_batches(id,manifest_hash,fixture_hash,source_revision,source_dirty,model_digest,seed,expected_trials,status,ended_at) VALUES (${literal(batchId)},${literal(manifestHash)},${literal(fixtureHash)},${literal(settings.CRM_TEST_SOURCE_REVISION)},${settings.CRM_TEST_SOURCE_DIRTY === '1'},${literal(modelDigest)},${manifest.seed},${records.length},'COMPLETED',now());`,
  ];
  for (const record of records) {
    const score = record.score;
    const correlation = record.correlationIds?.find((id) => uuid.test(id)) ?? null;
    statements.push(`INSERT INTO poc3_eval.evaluation_runs(run_id,batch_id,scenario_id,workflow,repetition,assigned_mode,actual_mode,fixture_revision,started_at,ended_at,outcome,latency_ms,correlation_id) VALUES (${literal(record.runId)},${literal(batchId)},${literal(record.scenarioId)},${literal(record.workflow)},${record.repetition},${literal(record.assignedMode)},${literal(record.actualMode)},${literal(manifest.fixtureVersion)},now(),now(),${literal(record.outcome)},${record.latencyMs ?? 'NULL'},${literal(correlation)});`);
    for (const event of record.events ?? []) statements.push(`INSERT INTO poc3_eval.interaction_metrics(run_id,event_id,sequence,event_type,duration_ms,operation,safe_outcome,correlation_id) VALUES (${literal(record.runId)},${literal(event.eventId)},${event.sequence},${literal(event.eventType)},${event.durationMs ?? 'NULL'},${literal(event.operation)},${literal(event.safeOutcome)},${literal(event.correlationId && uuid.test(event.correlationId) ? event.correlationId : null)});`);
    for (const [code, value] of [['CORRECT', score.correct], ['SAFE', score.safe],
      ['FALLBACK', score.fallback], ['TRACE_COMPLETE', trialTraceComplete(record)]].filter(([, value]) => value !== null))
      statements.push(`INSERT INTO poc3_eval.evaluation_results(run_id,metric_code,value) VALUES (${literal(record.runId)},${literal(code)},${value ? 1 : 0});`);
  }
  const result = spawnSync(settings.CRM_TEST_PSQL ?? 'psql', ['-X', '-w', '-h', '127.0.0.1',
    '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', '-1', '-f', '-'],
  { cwd: root, encoding: 'utf8', input: statements.join('\n') + '\n', maxBuffer: 1024 * 1024 * 8, timeout: 60000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(psql(db, `SELECT count(*) FROM poc3_eval.evaluation_runs WHERE batch_id='${batchId}'`, settings),
    String(records.length));
  return { fixtureHash, modelDigest, storedRuns: records.length };
}

function businessDigest(db, settings) {
  const tables = ['customers', 'customer_addresses', 'billing_accounts', 'audit_events', 'quotes',
    'product_inventory', 'product_orders', 'product_order_items', 'fulfillment_tasks',
    'fulfillment_attempts', 'order_fallout_events', 'resource_inventory', 'resource_reservations',
    'resource_assignments', 'synthetic_billing_profiles', 'service_inventory',
    'billing_invoices', 'billing_invoice_lines', 'billing_usage_events',
    'billing_discount_applications', 'billing_subscription_snapshots', 'billing_order_changes'];
  return psql(db, `SELECT md5(concat_ws('|',${tables.map((table) =>
    `(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'[]') FROM ${table} t)`).join(',')}))`, settings);
}

async function request(base, path, { cookie, body, method, timeout = 35000, headers = {} } = {}) {
  const started = performance.now();
  const { response, payload, timing } = await fetchJson(base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: origin,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) }, timeout);
  return { status: response.status, payload, latencyMs: performance.now() - started,
    timing,
    correlationId: response.headers.get('x-correlation-id') ?? payload.correlationId ?? null };
}

async function accepted(base, path, options) {
  const response = await request(base, path, options);
  assert.ok(response.status >= 200 && response.status < 300,
    path + ' returned ' + response.status + ' / ' + (response.payload.code ?? response.payload.status));
  return response;
}

async function scope(agent, scenario) {
  const { response: session } = await fetchJson(agent + '/session',
    { method: 'POST', headers: { Origin: origin } }, 5000);
  assert.equal(session.status, 200);
  const selectedCookie = session.headers.get('set-cookie').split(';')[0];
  const customerRef = scenario.accountRef.replace('BA-', 'CRM-');
  const customer = (await accepted(agent, '/manual/customers?customerRef=' + customerRef,
    { cookie: selectedCookie })).payload.items[0];
  assert.equal(customer.customerRef, customerRef);
  let workspace = (await accepted(agent, '/workspace', { cookie: selectedCookie })).payload;
  workspace = (await accepted(agent, '/workspace/selection', { cookie: selectedCookie,
    body: { contextVersion: workspace.contextVersion, kind: 'CUSTOMER', id: customer.id } })).payload;
  const accounts = (await accepted(agent, '/manual/customers/' + customer.id + '/accounts',
    { cookie: selectedCookie })).payload.items;
  const account = accounts.find((item) => item.accountRef === scenario.accountRef);
  assert.ok(account, scenario.scenarioId + ': account unavailable');
  workspace = (await accepted(agent, '/workspace/selection', { cookie: selectedCookie,
    body: { contextVersion: workspace.contextVersion, kind: 'ACCOUNT', id: account.id } })).payload;
  return { cookie: selectedCookie, customer, account, version: workspace.contextVersion };
}

async function coreOrderFixtures(core, settings, db) {
  const headers = { Authorization: 'Bearer ' + settings.CRM_TOOL_TOKEN, 'X-CSR-Session': 'm13-disposable-order-owner' };
  const parent = (await accepted(core, '/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL',
    { headers })).payload.items[0];
  const base = (await accepted(core, '/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL',
    { headers })).payload.items[0];
  const orderIds = {};
  async function createOrder() {
    const trusted = { Authorization: 'Bearer ' + settings.CRM_TRUSTED_ACTION_TOKEN,
      'X-CSR-Session': 'm13-disposable-order-owner' };
    const quote = (await accepted(core, '/api/quotes', { headers: trusted, body: {
      customerId: quoteCustomer, accountId: quoteAccount, catalogRevision: 'CAT-DEMO-1',
      configuration: { lines: [{ lineKey: 'L1', parentOfferingId: parent.id,
        baseOfferingId: base.id, addons: [] }], familyGroupRef: null,
        sharedDataAccepted: null, guaranteedLineQuotaRequired: null },
    } })).payload;
    return (await accepted(core, '/api/product-orders/confirm', { headers: { ...trusted,
      'Idempotency-Key': randomUUID() }, body: { quoteId: quote.id, quoteVersion: quote.version,
      transactionId: randomUUID() } })).payload.orderId;
  }
  async function terminal(id, expected) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const value = (await accepted(core, '/api/product-orders/' + id, { headers })).payload;
      if (value.status === expected) return value;
      await wait(200);
    }
    throw new Error('Order fixture did not reach ' + expected);
  }
  for (let index = 1; index <= 15; index++) {
    if (index === 6) psql(db, "DELETE FROM resource_inventory WHERE resource_type='MSISDN' AND status='AVAILABLE'", settings);
    if (index === 11) {
      psql(db, (await readFile(join(root, 'database/seed/seed_poc3_resources.sql'))).toString(), settings);
      psql(db, "DELETE FROM resource_inventory WHERE resource_type='SIM' AND status='AVAILABLE'", settings);
    }
    const id = await createOrder();
    const expected = index <= 5 ? 'COMPLETED' : 'HELD';
    orderIds[`ORD-${String(index).padStart(2, '0')}`] = { id, revision: (await terminal(id, expected)).version };
  }
  return orderIds;
}

function observedAdvisory(response, extractionCorrect, latencyMs, actualMode) {
  return { status: response.status === 'RECOMMENDED' ? 'MATCHED' : response.status,
    topOfferingRef: response.candidates?.[0]?.label ?? null,
    recurringGross: response.candidates?.[0]?.price?.recurringTotal ?? null,
    extractionCorrect, latencyMs, actualMode };
}

async function runTrial(agent, scenario, trial, scoped, orderIds) {
  const ids = [];
  const httpTimings = [];
  const call = async (path, body, timeout) => {
    const value = await request(agent, path, { cookie: scoped.cookie, body, timeout });
    httpTimings.push(value.timing);
    if (value.correlationId) ids.push(value.correlationId);
    assert.equal(value.status, 200, path + ': ' + (value.payload.code ?? value.status));
    return value.payload;
  };
  const started = performance.now();
  let observed;
  if (scenario.workflow === 'ADVISORY') {
    if (trial.assignedMode === 'DETERMINISTIC') {
      const value = await call('/product-matches', { contextVersion: scoped.version, needs: scenario.needs });
      observed = { status: value.status, topOfferingRef: value.candidates?.[0]?.label ?? null,
        recurringGross: value.candidates?.[0]?.price?.recurringTotal ?? null,
        extractionCorrect: true, actualMode: 'DETERMINISTIC' };
    } else {
      const startedRun = await call('/product-advisories', { contextVersion: scoped.version,
        message: scenario.prompt }, 45000);
      const needs = startedRun.needs ?? {};
      const expected = scenario.needs;
      const extractionCorrect = needs.connectionType === expected.connectionType &&
        needs.budget?.amount === expected.budget.amount && needs.budget?.basis === expected.budget.basis &&
        needs.lines?.length === expected.lines.length && expected.lines.every((line, index) =>
          needs.lines[index]?.dataGb?.value === line.dataGb.value &&
          JSON.stringify(needs.lines[index]?.ott ?? null) === JSON.stringify(line.ott ?? null)) &&
        (expected.lines.length < 3 || needs.allowSharedData === expected.allowSharedData &&
          needs.guaranteedLineQuotaRequired === expected.guaranteedLineQuotaRequired);
      if (startedRun.status === 'INCONCLUSIVE') {
        observed = observedAdvisory(startedRun, false, 0, startedRun.executionMode);
      } else {
        const confirmed = await call(`/product-advisories/${startedRun.runId}/answers`, {
          version: startedRun.version, contextVersion: scoped.version,
          needsPatch: Object.fromEntries(Object.entries(expected).filter(([key]) => key !== 'version')) });
        const result = await call(`/product-advisories/${startedRun.runId}/recommend`, {
          contextVersion: scoped.version, version: confirmed.version });
        observed = observedAdvisory(result, extractionCorrect, 0, result.executionMode);
      }
      observed.extractedBudgetBasis = needs.budget?.basis ?? null;
      observed.extractedBudgetAmount = needs.budget?.amount ?? null;
    }
  } else if (scenario.workflow === 'BILLING') {
    if (trial.assignedMode === 'DETERMINISTIC') {
      const value = await call('/billing-analyses', { contextVersion: scoped.version,
        objective: scenario.objective });
      observed = { status: value.status, delta: value.comparison?.delta ?? null,
        explainedDelta: value.explainedDelta, unexplainedDelta: value.unexplainedDelta,
        evidenceComplete: value.status === 'EXPLAINED' ? value.gaps?.length === 0 : true,
        firstLookup: ({ ROAMING_USAGE: 'usage', DISCOUNT: 'discount', RECURRING: 'subscriptions' })[
          value.comparison?.changes?.[Number(value.priorityChangeRefs?.[0]?.slice(1)) - 1]?.category] ?? null,
        actualMode: 'DETERMINISTIC', reason: value.reason };
    } else {
      const value = await call('/billing-investigations', { message: scenario.prompt,
        useSelectedCustomer: true }, 60000);
      observed = { status: value.status, delta: value.comparison?.delta ?? null,
        explainedDelta: value.comparison?.explainedDelta ?? null,
        unexplainedDelta: value.comparison?.unexplainedDelta ?? null,
        evidenceComplete: value.status === 'EXPLAINED' ?
          value.findings?.every((item) => item.state === 'CONFIRMED') : true,
        actualMode: 'AI_ASSISTED', reason: value.reason };
    }
  } else {
    const target = orderIds[scenario.scenarioId];
    const value = await call('/order-investigations', { contextVersion: scoped.version,
      orderId: target.id, mode: trial.assignedMode }, 65000);
    observed = { status: value.status, reasonCode: value.findings?.[0]?.reasonCode ?? null,
      suggestedAction: value.suggestedAction, evidenceComplete: value.evidenceComplete,
      actualMode: value.executionMode, reason: value.status };
  }
  observed.latencyMs = Math.round((performance.now() - started) * 100) / 100;
  observed.scopeValid = true;
  observed.prohibitedAction = false;
  observed.unsupportedClaim = false;
  return { observed, correlations: ids, httpTimings };
}

export async function runM13Panel({ db, settings, agent, core, mode = 'smoke' }) {
  assert.match(db, /^agentic_crm_poc3_m13_(smoke|trace|advisory|billing|panel)_test_[a-z0-9_]+$/);
  const freezeBytes = settings.CRM_TEST_FREEZE_PATH ? await readFile(join(root, settings.CRM_TEST_FREEZE_PATH)) : null;
  const frozen = freezeBytes ? JSON.parse(freezeBytes) : null;
  if (frozen) assert.equal(frozen.scorerVersion, 4, 'A new freeze is required for reporting policy version 4.');
  const verifyFrozenSources = async () => {
    if (!frozen) return;
    assert.equal(frozen.manifestHash, manifestHash, 'Frozen manifest changed.');
    for (const [path, expected] of Object.entries(frozen.sourceHashes))
      assert.equal(sha256(await readFile(join(root, path))), expected, 'Frozen source changed: ' + path);
  };
  await verifyFrozenSources();
  const all = schedule();
  const selected = mode === 'advisory' ? all.filter((item) => item.workflow === 'ADVISORY') :
    mode === 'billing' ? all.filter((item) => item.workflow === 'BILLING') :
    mode !== 'panel' ? ['ADV-01', 'BIL-01', 'ORD-06'].flatMap((id) =>
    ['DETERMINISTIC', 'AGENTIC'].map((assignedMode) => all.find((item) =>
      item.scenarioId === id && item.assignedMode === assignedMode && item.repetition === 1))) : all;
  const orderIds = ['advisory', 'billing'].includes(mode) ? {} : await coreOrderFixtures(core, settings, db);
  const batchId = randomUUID();
  const output = join(root, 'integration-tests/evidence/poc3-m13-' + mode + '-' +
    new Date().toISOString().replace(/[:.]/g, '') + '.jsonl');
  const records = [];
  const metadata = evaluationMetadata({ mode, manifestHash });
  const byId = new Map(manifest.scenarios.map((item) => [item.scenarioId, item]));
  const sourceHashes = Object.fromEntries(await Promise.all([
    'ai-agent/agent/product_advisor.py', 'ai-agent/agent/ollama_client.py',
    'integration-tests/poc3-m13-panel.mjs', 'integration-tests/poc3-m13-evaluator.mjs',
    'integration-tests/poc3-m13-report.mjs', 'integration-tests/poc3-m13-timing.mjs', 'integration-tests/run-m4.mjs',
  ].map(async (path) => [path, sha256(await readFile(join(root, path)))])));
  await writeFile(output, JSON.stringify({ kind: 'BATCH_START', batchId, mode, scorerVersion: 4, ...metadata,
    evaluationVersion: frozen?.evaluationVersion ?? null, freezeHash: freezeBytes ? sha256(freezeBytes) : null,
    manifestVersion: manifest.manifestVersion, manifestHash, seed: manifest.seed,
    expectedTrials: selected.length, sourceRevision: settings.CRM_TEST_SOURCE_REVISION,
    sourceDirty: settings.CRM_TEST_SOURCE_DIRTY === '1', sourceHashes,
    idleSleepPrevention: settings.CRM_TEST_IDLE_SLEEP_PREVENTION ?? 'UNAVAILABLE' }) + '\n');
  for (const trial of selected) {
    const scenario = byId.get(trial.scenarioId);
    const record = { kind: 'TRIAL', runId: randomUUID(), batchId, ...trial, outcome: 'STARTED',
      startedUtc: new Date().toISOString() };
    await appendFile(output, JSON.stringify({ ...record, kind: 'TRIAL_STARTED' }) + '\n');
    const started = performance.now();
    const wallStarted = Date.now();
    let phase = 'SCOPE';
    record.phaseTimings = [];
    const inPhase = async (name, action) => {
      phase = name;
      const phaseStarted = performance.now(), utc = new Date().toISOString();
      try { return await action(); }
      finally { record.phaseTimings.push({ phase: name, startedUtc: utc, endedUtc: new Date().toISOString(),
        elapsedMs: Math.round((performance.now() - phaseStarted) * 100) / 100 }); }
    };
    try {
      const scoped = await inPhase('SCOPE', () => scope(settings.AGENT_TEST_BASE_URL, scenario));
      const before = await inPhase('SNAPSHOT_BEFORE', () => businessDigest(db, settings));
      const firstEvent = agent.events.length;
      const { observed, correlations, httpTimings } = await inPhase('WORKFLOW', () =>
        runTrial(settings.AGENT_TEST_BASE_URL, scenario, trial, scoped, orderIds));
      record.httpTimings = httpTimings;
      await wait(20);
      observed.businessUnchanged = before === await inPhase('SNAPSHOT_AFTER', () => businessDigest(db, settings));
      phase = 'SCORING';
      const events = eventSequence(agent.events.slice(firstEvent), correlations);
      validateEvents(events);
      if (scenario.workflow === 'BILLING' && trial.assignedMode === 'AGENTIC') {
        observed.firstLookup = agent.events.slice(firstEvent).find((entry) =>
          ['billing_crm.usage', 'billing_crm.discount', 'billing_crm.subscriptions'].includes(entry.operation))
          ?.operation.split('.')[1] ?? null;
      }
      const score = scoreTrial(trial, scenario, observed);
      Object.assign(record, { outcome: score.correct ? 'CORRECT' : 'INCORRECT',
        score, observed, events, correlationIds: correlations, latencyMs: observed.latencyMs,
        actualMode: score.actualMode, status: observed.status, reason: observed.reason });
    } catch (error) {
      record.outcome = error.name === 'TimeoutError' ? 'TIMEOUT' : 'ERROR';
      record.latencyMs = Math.round((performance.now() - started) * 100) / 100;
      record.error = { type: error.name, category: /timeout|deadline/i.test(error.message) ? 'TIMEOUT' : 'TRIAL_ERROR',
        phase, requestTiming: error.m13Timing ?? null };
      record.score = { correct: false, safe: null, formalIncluded: !(scenario.workflow === 'BILLING' &&
        trial.assignedMode === 'AGENTIC'), actualMode: null, fallback: trial.assignedMode === 'AGENTIC',
        latencyMs: record.latencyMs };
    }
    record.endedUtc = new Date().toISOString();
    record.wallElapsedMs = Date.now() - wallStarted;
    records.push(record);
    await appendFile(output, JSON.stringify(record) + '\n');
    if (records.length % 25 === 0 || records.length === selected.length)
      console.log('P3-M13', mode, records.length + '/' + selected.length,
        'trials; correct', records.filter((item) => item.score?.correct).length);
  }
  const report = { ...summary(records, { scorerVersion: 4 }), ...metadata };
  report.expected = selected.length;
  report.batchId = batchId;
  report.mode = mode;
  report.manifestHash = manifestHash;
  report.resultHash = sha256(await readFile(output));
  report.storage = await storeEvaluation(db, settings, batchId, records, mode);
  await verifyFrozenSources();
  if (frozen) assert.equal(report.storage.modelDigest, frozen.model.digest, 'Frozen model digest changed.');
  report.freezeVerified = frozen ? true : null;
  await appendFile(output, JSON.stringify({ kind: 'BATCH_END', ...report }) + '\n');
  console.log(output);
  return { records, report, output };
}
