import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { runCustomerSearchLoad } from './customer-search-load.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pg = (name) => process.env.CRM_TEST_PG_BIN ? join(process.env.CRM_TEST_PG_BIN, name) : name;
const java = join(process.env.JAVA_HOME ?? '', 'bin', 'java');
const pgArgs = ['-w', '-h', '127.0.0.1'];
const toolToken = randomBytes(32).toString('hex');
const trustedToken = randomBytes(32).toString('hex');
const env = { ...process.env, CRM_TOOL_TOKEN: toolToken, CRM_TRUSTED_ACTION_TOKEN: trustedToken };
const databaseSuffix = process.pid + '_' + randomBytes(6).toString('hex');
const model = 'gemma4:e4b';
const ollama = 'http://127.0.0.1:11434';

function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr.trim());
  return result.stdout.trim();
}

function sql(db, statement) {
  return run(pg('psql'), ['-X', ...pgArgs, '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement]);
}

async function test(name, settings) {
  const started = performance.now();
  const child = spawn(process.execPath, ['integration-tests/' + name + '.mjs'], {
    cwd: root, env: settings, stdio: ['ignore', 'inherit', 'inherit'],
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, name + ' failed');
  console.log(name + ' elapsed ' + Math.round(performance.now() - started) + ' ms');
}

async function localhostPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const deadline = AbortSignal.timeout(3000);
  const force = () => child.kill('SIGKILL');
  deadline.addEventListener('abort', force, { once: true });
  try {
    await exited;
  } finally {
    deadline.removeEventListener('abort', force);
  }
}

async function start(group, executable, args, settings, cwd, ready) {
  const child = spawn(executable, args, {
    cwd: join(root, cwd), env: settings, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const service = { child, log: '', error: null };
  child.once('error', (error) => { service.error = error; });
  group.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { service.log = (service.log + chunk).slice(-8000); });
  }
  for (let retry = 0; retry < 100; retry += 1) {
    if (service.error) throw service.error;
    if (child.exitCode !== null) throw new Error(executable + ' exited during startup: ' + service.log);
    if (service.log.includes(ready)) return service;
    await wait(200);
  }
  throw new Error(executable + ' did not start: ' + service.log);
}

const counts = `SELECT (SELECT count(*) FROM customers), (SELECT count(*) FROM customer_addresses),
  (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM registration_drafts),
  (SELECT count(*) FROM creation_transactions), (SELECT count(*) FROM audit_events)`;

async function withCore(prefix, action) {
  const db = 'agentic_crm_' + prefix + '_test_' + databaseSuffix;
  const children = [];
  run(pg('createdb'), [...pgArgs, '--template=template0', db]);
  try {
    run(pg('psql'), ['-X', ...pgArgs, '-d', db, '-v', 'ON_ERROR_STOP=1', '-1', '-q',
      '-f', 'database/migrations/V001__create_crm_tables.sql', '-f', 'database/seed/seed_demo_customers.sql']);
    assert.equal(sql(db, counts), '50|50|50|0|0|0');
    const port = await localhostPort();
    const application = 'crm_m4_' + prefix + '_' + databaseSuffix;
    const base = 'http://127.0.0.1:' + port;
    const settings = {
      ...env, CRM_API_URL: base, CORE_CRM_BASE_URL: base + '/api', CRM_TEST_DB: db, CRM_TEST_PSQL: pg('psql'),
      CRM_DB_URL: 'jdbc:postgresql://127.0.0.1:' + (process.env.PGPORT ?? '5432') + '/' + db +
        '?options=-c%20role%3Dagentic_crm_app&ApplicationName=' + application,
      CRM_DB_USER: sql(db, 'SELECT current_user'), CRM_DB_PASSWORD: process.env.PGPASSWORD ?? '',
    };
    await start(children, java,
      ['-jar', 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar', '--server.port=' + port],
      settings, '.', 'Started CoreCrmApplication');
    const health = await fetch(base + '/api/health', { signal: AbortSignal.timeout(5000) });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'UP' });
    assert.equal(sql(db, "SELECT DISTINCT datname FROM pg_stat_activity WHERE application_name = '" + application + "'"), db);
    console.log(prefix + ' PostgreSQL ' + sql(db, 'SHOW server_version') + ' verified, fixture counts 50|50|50|0|0|0');
    await action({ db, settings, children });
  } finally {
    for (const child of children.reverse()) await stop(child);
    run(pg('dropdb'), pgArgs.concat(db));
  }
}

async function startAgent(children, settings, options = {}) {
  const port = await localhostPort();
  const config = { ...settings, OLLAMA_BASE_URL: ollama, OLLAMA_MODEL: model, ...options,
    AGENT_TEST_BASE_URL: 'http://127.0.0.1:' + port + '/api' };
  const agent = await start(children, '.venv/bin/python',
    ['-m', 'uvicorn', 'agent.main:app', '--host', '127.0.0.1', '--port', String(port)],
    config, 'ai-agent', 'Uvicorn running');
  return { agent, config };
}

async function traceSearch(db, origin, agent) {
  const session = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin },
    signal: AbortSignal.timeout(5000) });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const trace = randomUUID();
  const started = performance.now();
  const response = await fetch(origin + '/api/chat', { method: 'POST', headers: {
    Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Correlation-Id': trace,
  }, body: JSON.stringify({ message: 'Search for existing customers named Priya Sen.' }), signal: AbortSignal.timeout(65000) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-correlation-id'), trace);
  assert.equal((await response.json()).result.type, 'CUSTOMER_SEARCH');
  assert.equal(sql(db, "SELECT operation || '|' || outcome FROM audit_events WHERE correlation_id = '" + trace + "'"),
    'CUSTOMER_SEARCH|FOUND');
  assert.match(agent.log, new RegExp('"operation": "search_customer", "correlationId": "' + trace + '"'));
  console.log('Vite–agent–Core CRM–audit search trace ' + trace + ' elapsed ' + Math.round(performance.now() - started) + ' ms');
}

async function main() {
  assert.ok(process.env.JAVA_HOME, 'Set JAVA_HOME to JDK 17 after building Core CRM.');
  assert.equal(process.env.PGHOST ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for M4.');
  const models = await fetch(ollama + '/api/tags', { signal: AbortSignal.timeout(5000) });
  assert.ok((await models.json()).models.some(({ name }) => name === model), 'Install ' + model + ' in local Ollama.');
  const version = await fetch(ollama + '/api/version', { signal: AbortSignal.timeout(5000) });
  const ollamaVersion = (await version.json()).version;
  console.log('Node ' + process.version + ', Ollama ' + ollamaVersion + ', ' + model);

  if (process.argv.includes('--search-load')) {
    await withCore('search_load', async ({ db, settings, children }) => {
      const origin = 'http://127.0.0.1:3000';
      const { agent, config } = await startAgent(children, settings, {
        CRM_SESSION_TTL_SECONDS: '3600', CRM_UI_ORIGIN: origin,
      });
      const fixtures = JSON.parse(sql(db, `SELECT json_agg(row_to_json(c) ORDER BY customer_ref)
        FROM (SELECT customer_ref, full_name, mobile FROM customers) c`));
      const databaseEvidence = () => JSON.parse(sql(db, `SELECT json_build_object(
        'customers', (SELECT count(*) FROM customers),
        'addresses', (SELECT count(*) FROM customer_addresses),
        'accounts', (SELECT count(*) FROM billing_accounts),
        'drafts', (SELECT count(*) FROM registration_drafts),
        'transactions', (SELECT count(*) FROM creation_transactions),
        'searches', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json)
          FROM (SELECT correlation_id, outcome FROM audit_events WHERE operation = 'CUSTOMER_SEARCH') a)
      )`));
      await runCustomerSearchLoad({ api: config.AGENT_TEST_BASE_URL, origin, fixtures, agentStderr: agent.child.stderr,
        databaseEvidence, model, ollamaVersion });
    });
    return;
  }

  await withCore('phase4', async ({ settings }) => {
    await test('customer-read-smoke', settings);
    await test('registration-draft-smoke', settings);
  });
  await withCore('phase5', async ({ settings, children }) => {
    await test('customer-confirmation-smoke', settings);
    const port = await localhostPort();
    const unavailableDb = 'jdbc:postgresql://127.0.0.1:' + await localhostPort() + '/' + settings.CRM_TEST_DB;
    await start(children, java,
      ['-jar', 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar', '--server.port=' + port],
      { ...settings, CRM_DB_URL: unavailableDb }, '.', 'Started CoreCrmApplication');
    const health = await fetch('http://127.0.0.1:' + port + '/api/health', { signal: AbortSignal.timeout(6000) });
    const error = await health.json();
    assert.equal(health.status, 503);
    assert.equal(error.code, 'DATABASE_UNAVAILABLE');
    assert.ok(error.correlationId);
    assert.equal(health.headers.get('x-correlation-id'), error.correlationId);
    console.log('Database outage returned HTTP 503 with trace ' + error.correlationId);
  });
  await withCore('m4_agent', async ({ settings, children }) => {
    const live = await startAgent(children, settings, { CRM_SESSION_TTL_SECONDS: '3600' });
    await test('agent-chat-smoke', live.config);
    const short = await startAgent(children, settings, { CRM_SESSION_TTL_SECONDS: '4' });
    await test('agent-session-smoke', short.config);
    const noModel = await startAgent(children, settings, { OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() });
    await test('agent-trusted-actions-smoke', noModel.config);
    await test('agent-recovery-smoke', { ...settings, AGENT_RECOVERY_TEST_PORT: String(await localhostPort()) });
  });
  await withCore('m4_chat', async ({ db, settings, children }) => {
    const port = await localhostPort();
    const origin = 'http://127.0.0.1:' + port;
    const { agent, config } = await startAgent(children, settings, { CRM_UI_ORIGIN: origin, CRM_SESSION_TTL_SECONDS: '3600' });
    await start(children, process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(port)],
      { ...config, AGENT_PROXY_TARGET: new URL(config.AGENT_TEST_BASE_URL).origin }, 'chatbot-ui', 'Local:');
    await traceSearch(db, origin, agent);
    await test('chatbot-workflow-smoke', config);
    const evidence = sql(db, `SELECT count(*) FROM creation_transactions t
      JOIN registration_drafts d ON d.id = t.draft_id AND d.state = 'COMMITTED' AND d.version = t.draft_version
      JOIN customers c ON c.id = t.customer_id
      JOIN customer_addresses a ON a.customer_id = c.id
      JOIN billing_accounts b ON b.id = t.billing_account_id AND b.customer_id = c.id AND b.billing_address_id = a.id
      JOIN audit_events e ON e.transaction_id = t.id AND e.operation = 'CUSTOMER_CREATE' AND e.outcome = 'SUCCEEDED'`);
    assert.equal(evidence, '2');
    assert.equal(sql(db, 'SELECT count(*) FROM customers'), '52');
    console.log('Browser API workflow persisted two complete, linked registration outcomes and 52 total customers.');
  });
  console.log('M4 API and database suites passed.');
}

main().catch((error) => {
  console.error(error.message.replaceAll(toolToken, '[redacted]').replaceAll(trustedToken, '[redacted]'));
  process.exitCode = 1;
});
