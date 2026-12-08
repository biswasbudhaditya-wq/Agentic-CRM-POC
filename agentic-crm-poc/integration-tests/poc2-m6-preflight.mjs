import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual as equal } from 'node:util';
import { billingSnapshot, verifyBillingFixtures } from './poc2-m2-database.mjs';

const manifestPath = 'database/seed/poc2_billing_expected.json';
const manifest = JSON.parse(await readFile(new URL(`../${manifestPath}`, import.meta.url), 'utf8'));
const panel = ['P2-T01', 'P2-T02', 'P2-T03', 'P2-T04', 'P2-T05', 'P2-T06'];
const priority = { 'P2-P01A': 'usage', 'P2-P01B': 'discount' };
const preflight = 'P2-T04';
const question = 'Why is this customer’s latest bill higher than the previous bill?';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const snapshotDigest = (value) => digest(JSON.stringify(value));
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const isUuid = new RegExp(`^${uuid}$`);
const accountPath = new RegExp(`^/billing/customers/(${uuid})/accounts(?:/(${uuid})/(.*))?$`);
const evidencePath = new RegExp(`^invoices/(${uuid})/changes/(${uuid})/(usage|discount|subscriptions|orders/(${uuid}))$`);

export function evaluationSchedule(seed) {
  assert.ok(Number.isSafeInteger(seed), 'Use an integer seed in the JavaScript safe range.');
  const arrange = (group, fixtures) => fixtures.flatMap((fixture) => Array.from({ length: 5 }, (_, index) => {
    const repetition = index + 1;
    return { fixture, repetition, key: digest(`${seed}:${group}:${fixture}:${repetition}`) };
  })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    .map(({ fixture, repetition }, index) => ({ order: index + 1, fixture, repetition }));
  return { panel: arrange('panel', panel), priority: arrange('priority', Object.keys(priority))
    .map((trial) => ({ ...trial, expectedFirstFollowUp: priority[trial.fixture] })) };
}

export function readEvaluationSeed(args) {
  if (!args.length) return 42;
  assert.ok(args.length === 2 && args[0] === '--seed' && /^-?\d+$/.test(args[1]), 'Use --seed followed by an integer.');
  const seed = Number(args[1]);
  assert.ok(Number.isSafeInteger(seed), 'Use a safe integer seed.');
  return seed;
}

const configProbe = `
import hashlib, json, sys
sys.path.insert(0, 'ai-agent')
from agent import billing_investigation as investigation, billing_evidence as evidence, ollama_client as ollama
from agent.billing_crm import CRM_TIMEOUT
from experiments.poc2_deterministic_api import PRIORITY_TOOLS, PAIR_OBJECTIVE

def hash_json(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()

print(json.dumps({
    'promptHashes': {'search': hash_json(investigation.SEARCH_PROMPT), 'followUp': hash_json(investigation.INVESTIGATION_PROMPT),
                     'priorityObjective': hash_json(PAIR_OBJECTIVE)},
    'toolSchemaHashes': {'search': hash_json(investigation.SEARCH_TOOLS),
                         'followUpTemplate': hash_json(evidence.tool_schemas({name: ['<changeRef>'] for name in evidence.DESCRIPTIONS})),
                         'priorityInitial': hash_json(evidence.tool_schemas(PRIORITY_TOOLS))},
    'limits': {'crmReads': investigation.MAX_CRM_READS, 'modelRequests': investigation.MAX_MODEL_REQUESTS,
               'activeSeconds': investigation.MAX_ACTIVE_SECONDS, 'crmSeconds': CRM_TIMEOUT,
               'modelSeconds': investigation.MODEL_TIMEOUT, 'contextEstimateLimit': investigation.CONTEXT_LIMIT},
    'modelSettings': {'options': ollama.CHAT_OPTIONS, 'stream': ollama.CHAT_STREAM, 'think': ollama.CHAT_THINK},
}))
`;

export async function evaluationMetadata(root, run, seed) {
  for (const scenario of [...panel, ...Object.keys(priority), preflight]) assert.ok(manifest.cases[scenario], scenario);
  const sourcePaths = [manifestPath, 'database/seed/seed_demo_customers.sql', 'database/seed/seed_poc2_billing.sql',
    'database/migrations/V001__create_crm_tables.sql', 'database/migrations/V002__create_billing_evidence_tables.sql',
    'database/roles/create_poc2_billing_reader.sql', 'database/roles/grant_poc2_billing_read.sql',
    'ai-agent/requirements.txt', 'ai-agent/experiments/poc2_deterministic_api.py', 'ai-agent/experiments/poc2_model.py',
    'crm-backend/pom.xml', 'integration-tests/run-m4.mjs',
    'integration-tests/poc2-m2-database.mjs', 'integration-tests/poc2-m6-preflight.mjs'];
  for (const directory of ['ai-agent/agent', 'crm-backend/src/main']) {
    const entries = await readdir(join(root, directory), { recursive: true, withFileTypes: true });
    sourcePaths.push(...entries.filter((entry) => entry.isFile() && /\.(py|java|yml)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name).slice(root.length)));
  }
  const paths = sourcePaths.sort();
  const sourceHashes = Object.fromEntries(await Promise.all(paths.map(async (path) => [path, digest(await readFile(join(root, path)))])));
  return { seed, schedule: evaluationSchedule(seed), fixtureVersion: manifest.fixtureVersion, sourceHashes,
    revision: run('git', ['rev-parse', 'HEAD']), dirty: !!run('git', ['status', '--porcelain', '--untracked-files=normal']),
    backendJarSha256: digest(await readFile(join(root, 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar'))),
    ...JSON.parse(run(join(root, 'ai-agent/.venv/bin/python'), ['-c', configProbe])),
    questionSha256: digest(question), setup: 'fresh-session-and-explicit-workspace-customer',
  };
}

function classify(path) {
  const match = accountPath.exec(path);
  if (!match) return null;
  const [, customer, account, tail] = match;
  if (!account) return { operation: 'accounts', customer };
  if (tail === 'comparison') return { operation: 'comparison', customer, account };
  const evidence = evidencePath.exec(tail);
  if (!evidence) return null;
  const [, invoice, component, name, order] = evidence;
  return { operation: order ? 'order' : name, customer, account, invoice, component, ...(order ? { order } : {}) };
}

export async function withEvaluationCrm(crmBase, run) {
  const captured = [];
  const server = createServer(async (request, reply) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const path = url.pathname.startsWith('/api/') ? url.pathname.slice(4) : '';
    const billing = classify(path);
    const workspace = path === '/customers' || new RegExp(`^/customers/${uuid}$`).test(path);
    if (request.method !== 'GET' || (!billing && !workspace) || (billing && url.search)) {
      reply.writeHead(404).end();
      return;
    }
    const headers = Object.fromEntries(['authorization', 'x-csr-session', 'x-correlation-id', 'x-investigation-step-id']
      .filter((name) => typeof request.headers[name] === 'string').map((name) => [name, request.headers[name]]));
    try {
      const response = await fetch(crmBase + path + url.search, { headers, redirect: 'error', signal: AbortSignal.timeout(4500) });
      const raw = await response.text();
      if (billing) captured.push({ ...billing, status: response.status, data: JSON.parse(raw),
        correlationId: response.headers.get('x-correlation-id'), stepId: response.headers.get('x-investigation-step-id') });
      const echoed = Object.fromEntries(['x-correlation-id', 'x-investigation-step-id'].map((name) => [name, response.headers.get(name)])
        .filter(([, value]) => value !== null));
      reply.writeHead(response.status, { 'Content-Type': 'application/json', ...echoed }).end(raw);
    } catch {
      reply.writeHead(502, { 'Content-Type': 'application/json' }).end('{}');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    return await run(`http://127.0.0.1:${server.address().port}/api`, captured);
  } finally {
    const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await closed;
  }
}

export function databaseSnapshotHash(sql) {
  const tables = ['customers', 'customer_addresses', 'billing_accounts', 'registration_drafts', 'creation_transactions', 'audit_events'];
  // Hash all persisted values including audit rows. Write only the digest to the report.
  const crm = sql(`SELECT ${tables.map((table) => `(SELECT md5(coalesce(jsonb_agg(t ORDER BY id)::text, '')) FROM ${table} t)`).join(', ')}`);
  return snapshotDigest({ crm, billing: billingSnapshot(sql) });
}

export function verifyEvaluationFixtures(sql) {
  return verifyBillingFixtures(sql, billingSnapshot(sql));
}

const slices = (invoice) => [invoice?.periodStart, invoice?.totalAmount];
const amounts = (change) => manifest.changeFields.map((field) => change?.[field]);
const slots = ['base', 'roaming', 'discount', 'plan', 'other', 'offset'];
const cause = { roaming: 'ROAMING_USAGE_CHANGE', discount: 'DISCOUNT_EXPIRED', plan: 'RECURRING_ORDER_CHANGE' };

function sourceIds(operation, data) {
  if (operation === 'usage') return [...data.previous, ...data.current].map(({ id }) => id);
  if (operation === 'discount') return [data.previous.id];
  if (operation === 'subscriptions') return [data.previous.id, data.current.id];
  return operation === 'order' ? [data.id] : [];
}

function expectedSources(records, previous, current) {
  const invoiceForLine = new Map(records.invoice_lines.map((line) => [line.id, line.invoice_id]));
  const refs = new Map([previous, current].map((invoice) => [invoice.id, invoice.invoice_ref]));
  const usage = [previous, current].flatMap((invoice) => records.usage_events
    .filter((event) => invoiceForLine.get(event.invoice_line_id) === invoice.id)
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.id.localeCompare(b.id))
    .map((event, index) => ({ id: event.id, type: 'USAGE_EVENT', displayRef: `${invoice.invoice_ref} / roaming event ${index + 1}` })));
  const credit = records.discount_applications.map((item) => ({ id: item.id, type: 'DISCOUNT_APPLICATION',
    displayRef: `${refs.get(invoiceForLine.get(item.invoice_line_id))} / discount` }));
  const plans = [previous, current].flatMap((invoice) => records.subscription_snapshots.filter((item) => item.invoice_id === invoice.id)
    .map((item) => ({ id: item.id, type: 'SUBSCRIPTION_SNAPSHOT', displayRef: `${invoice.invoice_ref} / subscription` })));
  const orders = records.order_changes.map((item) => ({ id: item.id, type: 'ORDER_CHANGE', displayRef: `${current.invoice_ref} / linked order` }));
  return { usage, discount: credit, subscriptions: plans, order: orders };
}

export function scoreEvaluationTrial(fixture, binding, result, reads, steps) {
  const expected = manifest.cases[fixture];
  const records = binding.records;
  const [previous, current] = records.invoices.filter((invoice) => invoice.status === 'FINALIZED')
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  const observed = reads.find((read) => read.operation === 'comparison')?.data;
  const changes = result.comparison?.changes ?? [];
  const componentById = new Map(records.charge_components.map(({ id }) => [id, slots[Number(id.slice(-6)) - 1]]));
  const semantic = new Map((observed?.changes ?? []).map((change, index) => [componentById.get(change.componentId), changes[index]]));
  const expectedReads = [...(expected.sources.usage ? ['usage'] : []), ...(expected.sources.discount ? ['discount'] : []),
    ...(expected.sources.snapshots ? ['subscriptions'] : []), ...(expected.sources.order ? ['order'] : [])];
  const sourceFixtures = expectedSources(records, previous, current);
  const followUps = reads.slice(2);
  const names = followUps.map(({ operation }) => operation);
  const scope = { usage: 'roaming', discount: 'discount', subscriptions: 'plan', order: 'plan' };
  const expectedEvidence = { roaming: sourceFixtures.usage, discount: sourceFixtures.discount,
    plan: [...sourceFixtures.subscriptions, ...sourceFixtures.order] };
  const evidence = new Map((result.evidence ?? []).map((item) => [item.ref, item]));
  const findings = new Map((result.findings ?? []).map((item) => [item.changeRef, item]));
  const linkedRefs = new Set();
  const verifiedSourceIds = [];
  const checks = {
    scope: result.customer?.id === binding.customer && result.account?.id === binding.account && result.account?.accountRef === expected.accountRef &&
      reads.every((read) => read.customer === binding.customer && (!read.account || read.account === binding.account)),
    status: result.status === expected.status && result.reason === (expected.status === 'EXPLAINED' ? 'RECONCILED' : 'EVIDENCE_MISSING'),
    amounts: result.comparison?.currency === manifest.currency && result.comparison.delta === expected.delta &&
      result.comparison.explainedDelta === expected.explainedDelta && result.comparison.unexplainedDelta === expected.unexplainedDelta &&
      equal([slices(result.comparison.previous), slices(result.comparison.current)], Object.entries(expected.invoices)) &&
      changes.length === Object.keys(expected.changes).length && semantic.size === changes.length &&
      Object.entries(expected.changes).every(([slot, fields]) => equal(amounts(semantic.get(slot)), fields)) &&
      equal(changes.map(({ category, label }) => [category, label]), observed?.changes?.map(({ category, label }) => [category, label])),
    lookups: equal(reads.slice(0, 2).map(({ operation }) => operation), ['accounts', 'comparison']) &&
      equal(names.toSorted(), expectedReads.toSorted()) && (!names.includes('order') || names.indexOf('order') > names.indexOf('subscriptions')) &&
      followUps.every((read) => read.status === 200 && read.invoice === current.id && componentById.get(read.component) === scope[read.operation] &&
        equal(sourceIds(read.operation, read.data), sourceFixtures[read.operation].map(({ id }) => id))),
    trace: equal(steps.map(({ step }) => step), Array.from({ length: steps.length }, (_, index) => index + 1)) &&
      new Set(steps.map(({ stepId }) => stepId)).size === steps.length &&
      equal(steps.filter(({ operation }) => operation.startsWith('billing_crm.')).map(({ stepId, operation }) => [stepId, operation]),
        reads.map(({ stepId, operation }) => [stepId, `billing_crm.${operation}`])),
    evidence: findings.size === changes.length && evidence.size === (result.evidence ?? []).length &&
      Object.entries(expected.changes).every(([slot, fields]) => {
        const item = findings.get(semantic.get(slot)?.changeRef);
        if (!item || item.amount !== fields[2]) return false;
        if (!expected.confirmed.includes(slot)) return item.state === 'UNVERIFIED' && item.causeCode === 'UNVERIFIED' && !item.evidenceRefs.length;
        if (item.state !== 'CONFIRMED' || item.causeCode !== cause[slot]) return false;
        const sources = expectedEvidence[slot];
        if (item.evidenceRefs.length !== sources.length) return false;
        return item.evidenceRefs.every((ref, index) => {
          const actual = evidence.get(ref);
          const source = sources[index];
          if (linkedRefs.has(ref) || actual?.type !== source.type || actual?.displayRef !== source.displayRef) return false;
          linkedRefs.add(ref);
          verifiedSourceIds.push(source.id);
          return true;
        });
      }) && linkedRefs.size === evidence.size,
  };
  return { passed: Object.values(checks).every(Boolean), checks, verifiedSourceIds: checks.lookups && checks.evidence ? verifiedSourceIds : [] };
}

function traceFor(log, correlation) {
  return log.split('\n').flatMap((line) => {
    const start = line.indexOf('{"operation":');
    if (start === -1) return [];
    try {
      const { correlationId, runId, operation, step, stepId, outcome, durationMs } = JSON.parse(line.slice(start));
      if (correlationId !== correlation || !isUuid.test(runId)) return [];
      return [{ correlationId, runId, operation, step, stepId, outcome, durationMs }];
    } catch {
      return [];
    }
  });
}

export async function runEvaluationTrial({ agent, base, origin, captured, fixtures, sql, trial }) {
  const { fixture } = trial;
  const binding = fixtures[fixture];
  const customerRef = `CRM-${manifest.cases[fixture].accountRef.slice(3)}`;
  let cookie;
  async function call(path, method, body, correlation = randomUUID()) {
    const headers = { Origin: origin, 'X-Correlation-Id': correlation };
    if (body) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(35000) });
    if (!response.ok || response.status !== 200) {
      const failure = new Error(`Unexpected evaluation HTTP status for ${path.split('/').slice(0, 2).join('/')}.`);
      failure.httpStatus = response.status;
      throw failure;
    }
    assert.equal(response.headers.get('x-correlation-id'), correlation);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return response.json();
  }

  trial.stage = 'workspace_setup';
  await call('/session', 'POST', {});
  assert.ok(cookie, 'The evaluation did not receive a fresh CSR session.');
  const chat = await call('/chat', 'POST', { message: `Search for the existing customer with reference ${customerRef}.` });
  assert.equal(chat.result?.type, 'CUSTOMER_SEARCH');
  assert.deepEqual(chat.result.data.items.map(({ id }) => id), [binding.customer], 'Unexpected fixture customer from workspace search.');
  const selected = await call(`/customers/${binding.customer}`, 'GET');
  assert.equal(selected.id, binding.customer);

  const correlation = randomUUID();
  Object.assign(trial, { stage: 'billing', correlationId: correlation, beforeSnapshot: databaseSnapshotHash(sql) });
  const started = performance.now();
  try {
    let result, steps;
    try {
      result = await call('/billing-investigations', 'POST', { message: question, useSelectedCustomer: true }, correlation);
    } finally {
      trial.elapsedMs = Math.round(performance.now() - started);
      let trace = [];
      for (let poll = 0; poll < 10; poll += 1) {
        trace = traceFor(agent.log, correlation);
        if (trace.some((step) => step.operation === 'billing_investigation')) break;
        await wait(50);
      }
      steps = trace.filter(({ stepId }) => stepId);
      const crmCalls = steps.filter(({ operation }) => operation.startsWith('billing_crm.'));
      const lookups = crmCalls.map(({ operation }) => operation.slice('billing_crm.'.length));
      Object.assign(trial, { runId: result?.runId ?? trace[0]?.runId ?? null, status: result?.status ?? null,
        stopReason: result?.reason ?? null, delta: result?.comparison?.delta ?? null,
        explainedDelta: result?.comparison?.explainedDelta ?? null, unexplainedDelta: result?.comparison?.unexplainedDelta ?? null,
        lookups, crmRequests: crmCalls.length, modelRequests: steps.filter(({ operation }) => operation.startsWith('model.')).length,
        followUpRequests: lookups.filter((operation) => !['accounts', 'comparison'].includes(operation)).length, steps });
    }
    const reads = captured.filter(({ correlationId }) => correlationId === correlation);
    trial.score = scoreEvaluationTrial(fixture, binding, result, reads, steps);
    trial.stage = 'scored';
  } finally {
    trial.afterSnapshot = databaseSnapshotHash(sql);
    trial.databaseUnchanged = trial.beforeSnapshot === trial.afterSnapshot;
    assert.ok(trial.databaseUnchanged, 'Billing changed the disposable database during evaluation.');
  }
}

export async function runEvaluationPreflight({ report, ...dependencies }) {
  report.preflight = { fixture: preflight };
  await runEvaluationTrial({ ...dependencies, trial: report.preflight });
  assert.ok(report.preflight.score?.passed, 'The evaluation preflight did not match the independent expectations.');
}

export function summarizeEvaluationTrials(trials) {
  const times = trials.map(({ elapsedMs }) => elapsedMs).filter(Number.isFinite).toSorted((a, b) => a - b);
  const percentile = (q) => times[Math.ceil(times.length * q) - 1] ?? null;
  return {
    trials: trials.length,
    passed: trials.filter(({ score }) => score?.passed).length,
    partial: trials.filter(({ status }) => status === 'PARTIAL').length,
    crmRequests: trials.reduce((count, trial) => count + (trial.crmRequests ?? 0), 0),
    followUpRequests: trials.reduce((count, trial) => count + (trial.followUpRequests ?? 0), 0),
    modelRequests: trials.reduce((count, trial) => count + (trial.modelRequests ?? 0), 0),
    latencyMs: { count: times.length, p50: percentile(0.50), p95: percentile(0.95) },
  };
}

async function runScheduledPanel({ report, ...dependencies }, guardTrials, progress, group = 'panel') {
  const schedule = report.schedule[group];
  report.trials = [];
  for (const planned of [...schedule, ...guardTrials]) {
    const trial = { ...planned };
    dependencies.captured.length = 0;
    const results = trial.guard ? (report.guardTrials ??= []) : report.trials;
    results.push(trial);
    try {
      await runEvaluationTrial({ ...dependencies, trial });
    } catch (error) {
      trial.failure = { stage: trial.stage, type: error.name, ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}) };
      if (trial.databaseUnchanged === false) throw error;
    }
    const actual = group === 'priority' && trial.score?.passed ? trial.lookups[2] : null;
    if (progress && (trial.order % 5 === 0 || !trial.score?.passed || (actual && actual !== planned.expectedFirstFollowUp))) {
      console.log(`[${trial.order}/${schedule.length}] ${trial.fixture} ${trial.status ?? trial.failure?.stage ?? 'unknown'} ` +
        (actual ? `first read ${actual} ${actual === planned.expectedFirstFollowUp ? 'PASS' : 'PRIORITY FAIL'}` :
          trial.score?.passed ? 'PASS' : `FAIL (${trial.stopReason ?? trial.failure?.type ?? 'score'})`));
    }
  }
  report.summary = summarizeEvaluationTrials(report.trials);
  const fixtures = [...new Set(schedule.map(({ fixture }) => fixture))].sort();
  report.perScenario = Object.fromEntries(fixtures.map((fixture) => [fixture,
    summarizeEvaluationTrials(report.trials.filter((trial) => trial.fixture === fixture))]));
}

export async function runDeterministicPanel(study) {
  await runScheduledPanel(study, [{ fixture: 'P2-T12', guard: 'zero-residual-partial' }], false);
  const { report } = study;
  const allRuns = [...report.trials, ...report.guardTrials];
  assert.ok(allRuns.every((trial) => trial.score?.passed && trial.databaseUnchanged && trial.modelRequests === 0),
    'The deterministic baseline did not satisfy all scoring and isolation checks. See the per-trial report.');
}

export function evaluateLivePanelGate(trials) {
  const required = 27;
  const scheduled = 30;
  const scored = trials.filter(({ score }) => score?.passed).length;
  const databaseUnchanged = trials.every((trial) => !trial.beforeSnapshot || trial.databaseUnchanged === true);
  return { required, scheduled, scored, databaseUnchanged,
    passed: trials.length === scheduled && scored >= required && databaseUnchanged };
}

export async function runLivePanel(study) {
  await runScheduledPanel(study, [], true);
  const { report } = study;
  report.failures = report.trials.filter((trial) => !trial.score?.passed).map((trial) => ({
    order: trial.order, fixture: trial.fixture, repetition: trial.repetition, stage: trial.stage,
    runId: trial.runId ?? null, correlationId: trial.correlationId ?? null,
    reason: trial.failure?.type ?? trial.stopReason ?? 'SCORE_MISMATCH',
    failedChecks: Object.entries(trial.score?.checks ?? {}).filter(([, passed]) => !passed).map(([name]) => name),
  }));
  report.panelGate = evaluateLivePanelGate(report.trials);
}

const coreContrasts = [
  ['roaming-versus-discount', 'P2-T01', ['usage'], 'P2-T02', ['discount']],
  ['discount-versus-recurring', 'P2-T02', ['discount'], 'P2-T03', ['subscriptions', 'order']],
  ['linked-versus-missing-order', 'P2-T03', ['subscriptions', 'order'], 'P2-T06', ['subscriptions']],
];

function scorePairs(trials, name, leftFixture, rightFixture, leftCheck, rightCheck) {
  const arms = [leftFixture, rightFixture];
  const expected = [leftCheck, rightCheck];
  const pairs = Array.from({ length: 5 }, (_, index) => {
    const repetition = index + 1;
    const outcomes = arms.map((fixture, side) => {
      const matches = trials.filter((trial) => trial.fixture === fixture && trial.repetition === repetition);
      const [trial] = matches;
      const followUps = trial?.lookups?.slice(2) ?? [];
      const passed = matches.length === 1 && trial.score?.passed === true && trial.databaseUnchanged === true && expected[side](followUps);
      return { fixture, runId: trial?.runId ?? null, correlationId: trial?.correlationId ?? null,
        followUps, passed, fixtureChecksPassed: trial?.score?.passed === true };
    });
    return { repetition, arms: outcomes, passed: outcomes.every((arm) => arm.passed) };
  });
  const passedPairs = pairs.filter(({ passed }) => passed).length;
  return { name, required: 4, total: 5, passedPairs, passed: passedPairs >= 4, pairs };
}

export function scoreCoreAdaptation(trials) {
  return coreContrasts.map(([name, left, leftPath, right, rightPath]) => scorePairs(trials, name, left, right,
    (reads) => equal(reads, leftPath), (reads) => equal(reads, rightPath)));
}

export function scorePriorityAdaptation(trials) {
  const [left, right] = Object.keys(priority);
  return scorePairs(trials, 'same-tools-priority', left, right, (reads) => reads[0] === priority[left],
    (reads) => reads[0] === priority[right]);
}

export async function readCoreAdaptationReport(root, evaluation) {
  const evidence = 'integration-tests/evidence';
  const files = (await readdir(join(root, evidence))).filter((name) => /^poc2-m6-live-.*\.json$/.test(name)).sort().reverse();
  const parity = ['seed', 'fixtureVersion', 'model', 'modelDigest', 'ollamaVersion', 'workspaceSetup',
    'questionSha256', 'limits', 'modelSettings'];
  const sameSources = Object.keys(evaluation.sourceHashes).filter((path) =>
    /^(database\/|crm-backend\/|ai-agent\/agent\/)/.test(path));
  for (const file of files) {
    const path = `${evidence}/${file}`;
    const raw = await readFile(join(root, path));
    const prior = JSON.parse(raw);
    if (!prior.panelGate || !prior.modelDigestUnchanged || !parity.every((field) => equal(prior[field], evaluation[field])) ||
        !sameSources.every((source) => prior.sourceHashes?.[source] === evaluation.sourceHashes[source]) ||
        prior.promptHashes?.followUp !== evaluation.promptHashes.followUp ||
        prior.toolSchemaHashes?.followUpTemplate !== evaluation.toolSchemaHashes.followUpTemplate) continue;
    const planned = prior.trials?.map(({ order, fixture, repetition }) => ({ order, fixture, repetition }));
    if (!equal(planned, evaluation.schedule.panel)) continue;
    return { path, sha256: digest(raw), contrasts: scoreCoreAdaptation(prior.trials) };
  }
  throw new Error(`No compatible completed live core panel was found for seed ${evaluation.seed}.`);
}

export async function runPriorityPanel(study) {
  await runScheduledPanel(study, [], true, 'priority');
  const { report } = study;
  report.priorityContrast = scorePriorityAdaptation(report.trials);
  report.adaptationGate = {
    passed: report.corePanel.contrasts.every((contrast) => contrast.passed) && report.priorityContrast.passed,
    databaseUnchanged: report.trials.every((trial) => !trial.beforeSnapshot || trial.databaseUnchanged === true),
  };
  report.adaptationGate.passed &&= report.adaptationGate.databaseUnchanged;
}
