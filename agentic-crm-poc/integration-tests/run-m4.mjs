import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { runCustomerSearchLoad } from './customer-search-load.mjs';
import { searchPrompt, withCustomerSearchTrace } from './customer-search-trace.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pg = (name) => process.env.CRM_TEST_PG_BIN ? join(process.env.CRM_TEST_PG_BIN, name) : name;
const java = join(process.env.JAVA_HOME ?? '', 'bin', 'java');
const pgArgs = ['-w', '-h', '127.0.0.1'];
const toolToken = randomBytes(32).toString('hex');
const trustedToken = randomBytes(32).toString('hex');
const billingToken = randomBytes(32).toString('hex');
const billingPassword = randomBytes(32).toString('hex');
const evaluationPassword = randomBytes(32).toString('hex');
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
  const service = { child, log: '', error: null, events: [], pendingLine: '' };
  child.once('error', (error) => { service.error = error; });
  group.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      service.log = (service.log + chunk).slice(-30000);
      if (!settings.CRM_TEST_CAPTURE_EVENTS) return;
      const lines = (service.pendingLine + chunk.toString()).split('\n');
      service.pendingLine = lines.pop();
      for (const line of lines) {
        const offset = line.indexOf('{"operation":');
        if (offset < 0) continue;
        try {
          const item = JSON.parse(line.slice(offset));
          if (typeof item.correlationId === 'string' && typeof item.operation === 'string')
            service.events.push(item);
        } catch { /* Do not let malformed logs alter the tested request. */ }
      }
    });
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

async function withCore(prefix, action, { billing = false, billingApi = false, billingRevisionUpgrade = false, evaluationApi = false, onCleanup } = {}) {
  const db = 'agentic_crm_' + prefix + '_test_' + databaseSuffix;
  const children = [];
  const billingLogin = 'crm_billing_' + databaseSuffix;
  const evaluationLogin = 'crm_eval_' + databaseSuffix;
  let loginCreated = false;
  let evaluationLoginCreated = false;
  run(pg('createdb'), [...pgArgs, '--template=template0', db]);
  try {
    const psql = (args) => run(pg('psql'), ['-X', ...pgArgs, '-d', db, '-v', 'ON_ERROR_STOP=1',
      '-v', 'VERBOSITY=verbose', '-q', ...args]);
    psql(['-1', '-f', 'database/migrations/V001__create_crm_tables.sql', '-f', 'database/seed/seed_demo_customers.sql']);
    assert.equal(sql(db, counts), '50|50|50|0|0|0');
    if (billing || billingApi) {
      psql(['-1', '-f', 'database/migrations/V002__create_billing_evidence_tables.sql',
        '-f', 'database/roles/grant_poc2_billing_read.sql']);
    }
    psql(['-1', '-f', 'database/migrations/V003__extend_billing_accounts.sql']);
    psql(['-1', '-f', 'database/migrations/V003_1__number_public_references.sql']);
    if (billingApi) {
      const evidenceTables=['billing_invoices','billing_charge_components','billing_invoice_lines','billing_usage_events','billing_discount_applications','billing_order_changes','billing_subscription_snapshots'];
      const snapshot=()=>JSON.stringify(evidenceTables.map(t=>sql(db,`SELECT coalesce(jsonb_agg(t ORDER BY to_jsonb(t)::text)::text,'[]') FROM ${t} t`)));
      if(billingRevisionUpgrade)psql(['-1','-f','database/seed/seed_poc2_billing.sql']);
      const before=snapshot();psql(['-1', '-f', 'database/migrations/V011__billing_evidence_revisions.sql']);
      assert.equal(snapshot(),before,'Revision migration must preserve every existing billing source row');
      if(billingRevisionUpgrade)console.log('V011 upgrade over populated billing fixtures preserved all seven source tables.');
    }
    const port = await localhostPort();
    const application = 'crm_m4_' + prefix + '_' + databaseSuffix;
    const base = 'http://127.0.0.1:' + port;
    const settings = {
      ...env, CRM_API_URL: base, CORE_CRM_BASE_URL: base + '/api', CRM_TEST_DB: db, CRM_TEST_PSQL: pg('psql'),
      CRM_BILLING_READ_TOKEN: '',
      CRM_EVAL_DB_URL: '', CRM_EVAL_DB_USER: '', CRM_EVAL_DB_PASSWORD: '',
      CRM_DB_URL: 'jdbc:postgresql://127.0.0.1:' + (process.env.PGPORT ?? '5432') + '/' + db +
        '?options=-c%20role%3Dagentic_crm_app&ApplicationName=' + application,
      CRM_DB_USER: sql(db, 'SELECT current_user'), CRM_DB_PASSWORD: process.env.PGPASSWORD ?? '',
    };
    if (billingApi) {
      sql(db, `CREATE ROLE ${billingLogin} LOGIN IN ROLE agentic_crm_billing_reader PASSWORD '${billingPassword}'`);
      loginCreated = true;
      Object.assign(settings, {
        CRM_BILLING_READ_TOKEN: billingToken, CRM_BILLING_DB_USER: billingLogin, CRM_BILLING_DB_PASSWORD: billingPassword,
        CRM_BILLING_DB_URL: settings.CRM_DB_URL.split('?')[0] + '?ApplicationName=' + application + '_billing',
      });
    }
    if (evaluationApi) {
      psql(['-1', '-f', 'database/migrations/V010__create_evaluation_schema.sql',
        '-f', 'database/migrations/V010_1__evaluation_analytics_archive.sql']);
      sql(db, `CREATE ROLE ${evaluationLogin} LOGIN IN ROLE agentic_crm_eval_reader PASSWORD '${evaluationPassword}'`);
      evaluationLoginCreated = true;
      Object.assign(settings, { CRM_EVAL_DB_USER: evaluationLogin, CRM_EVAL_DB_PASSWORD: evaluationPassword,
        CRM_EVAL_DB_URL: settings.CRM_DB_URL.split('?')[0] + '?ApplicationName=' + application + '_evaluation' });
    }
    const core = await start(children, java,
      ['-jar', 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar', '--server.port=' + port],
      settings, '.', 'Started CoreCrmApplication');
    const health = await fetch(base + '/api/health', { signal: AbortSignal.timeout(5000) });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'UP' });
    assert.equal(sql(db, "SELECT DISTINCT datname FROM pg_stat_activity WHERE application_name = '" + application + "'"), db);
    if (billingApi) {
      const search = await fetch(base + '/api/billing/customers?customerRef=CRM-000001', { headers: {
        Authorization: 'Bearer ' + billingToken, 'X-CSR-Session': 'poc2-db-binding',
      }, signal: AbortSignal.timeout(5000) });
      assert.equal(search.status, 200, await search.text());
      assert.equal(sql(db, `SELECT DISTINCT datname || '|' || usename FROM pg_stat_activity
        WHERE application_name = '${application}_billing'`), `${db}|${billingLogin}`);
    }
    if (evaluationApi) {
      const response = await fetch(base + '/api/evaluations', { headers: {
        Authorization: 'Bearer ' + toolToken, 'X-CSR-Session': 'm14-disposable-binding' }, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200, await response.text());
      assert.equal(sql(db, `SELECT DISTINCT datname || '|' || usename FROM pg_stat_activity WHERE application_name='${application}_evaluation'`), `${db}|${evaluationLogin}`);
      console.log('Evaluation read pool binding and restricted login verified.');
    }
    console.log(prefix + ' PostgreSQL ' + sql(db, 'SHOW server_version') + ' verified, fixture counts 50|50|50|0|0|0');
    await action({ db, settings, children, psql, core });
  } finally {
    for (const child of children.reverse()) await stop(child);
    try {
      run(pg('dropdb'), pgArgs.concat(db));
    } finally {
      if (loginCreated) sql('postgres', `DROP ROLE ${billingLogin}`);
      if (evaluationLoginCreated) sql('postgres', `DROP ROLE ${evaluationLogin}`);
    }
    if (onCleanup) {
      const [databaseRemoved, loginRemoved, evaluationLoginRemoved] = sql('postgres', `SELECT
        NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${db}'),
        NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${billingLogin}'),
        NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${evaluationLogin}')`).split('|').map((item) => item === 't');
      const servicesStopped = children.every((child) => !child.pid || child.exitCode !== null || child.signalCode !== null);
      onCleanup({ databaseRemoved, loginRemoved, evaluationLoginRemoved, servicesStopped });
      assert.ok(databaseRemoved && loginRemoved && evaluationLoginRemoved && servicesStopped, 'Disposable resources were not fully cleaned up.');
    }
  }
}

async function startAgent(children, settings, options = {}, entry = []) {
  const port = await localhostPort();
  const config = { ...settings, OLLAMA_BASE_URL: ollama, OLLAMA_MODEL: model, ...options,
    AGENT_TEST_BASE_URL: 'http://127.0.0.1:' + port + '/api' };
  const agent = await start(children, '.venv/bin/python',
    ['-m', 'uvicorn', ...(entry.length ? entry : ['agent.main:app']), '--host', '127.0.0.1', '--port', String(port)],
    config, 'ai-agent', 'Uvicorn running');
  return { agent, config };
}

async function startWorkspaceProxy(children, origin, config) {
  return await start(children, process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', new URL(origin).port],
    { ...config, AGENT_PROXY_TARGET: new URL(config.AGENT_TEST_BASE_URL).origin }, 'chatbot-ui', 'Local:');
}

async function traceSearch(db, origin, agent, record = () => {}) {
  const session = await fetch(origin + '/api/session', { method: 'POST', headers: { Origin: origin },
    signal: AbortSignal.timeout(5000) });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const trace = randomUUID();
  const started = performance.now();
  const body = { message: searchPrompt };
  record('chat_request', { method: 'POST', path: '/api/chat', body, correlationId: trace });
  const response = await fetch(origin + '/api/chat', { method: 'POST', headers: {
    Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Correlation-Id': trace,
  }, body: JSON.stringify(body), signal: AbortSignal.timeout(65000) });
  const payload = await response.json();
  record('chat_response', { status: response.status, body: payload, correlationId: response.headers.get('x-correlation-id') });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-correlation-id'), trace);
  assert.equal(payload.result.type, 'CUSTOMER_SEARCH');
  assert.deepEqual(payload.result.data.items.map((item) => item.customerRef), ['CRM-000002', 'CRM-000004']);
  assert.equal(sql(db, "SELECT operation || '|' || outcome FROM audit_events WHERE correlation_id = '" + trace + "'"),
    'CUSTOMER_SEARCH|FOUND');
  assert.match(agent.log, new RegExp('"operation": "search_customer", "correlationId": "' + trace + '"'));
  console.log('Vite–agent–Core CRM–audit search trace ' + trace + ' elapsed ' + Math.round(performance.now() - started) + ' ms');
}

async function main() {
  assert.ok(process.env.JAVA_HOME, 'Set JAVA_HOME to JDK 17 after building Core CRM.');
  assert.equal(process.env.PGHOST ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for M4.');
  if(process.argv[2]==='--poc3-contextual-human'){
    assert.ok(process.argv.length===3||process.argv.length===4&&process.argv[3]==='--check');env.CRM_FULFILLMENT_ENABLED='false';
    let finish;const stopHuman=()=>finish?.();process.on('SIGINT',stopHuman);process.on('SIGTERM',stopHuman);
    try{await withCore('poc3_contextual_human',async({settings,children,psql})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql','-f','database/migrations/V004__create_product_catalog.sql',
        '-f','database/seed/seed_poc3_catalog.sql','-f','database/migrations/V005__create_quotes.sql',
        '-f','database/migrations/V006__create_product_inventory.sql','-f','database/seed/seed_poc3_inventory_test.sql']);
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,CRM_CONTEXTUAL_ASSISTANCE_ENABLED:'true'});
      await startWorkspaceProxy(children,origin,config);
      assert.equal((await fetch(origin+'/poc3',{signal:AbortSignal.timeout(5000)})).status,200);
      console.log('Disposable observed-trial workspace: '+origin+'/poc3');
      console.log('Observer form: '+root+'docs/poc3/design/contextual-observer.html');
      if(process.argv[3]==='--check'){console.log('Startup/cleanup check only; zero human observations recorded.');return;}
      console.log('Use the frozen CA-HUMAN-1 protocol. Export every observation, then press Enter to clean up.');
      process.stdin.resume();try{await new Promise(resolve=>{finish=resolve;process.stdin.once('data',resolve);});}finally{process.stdin.pause();}
    },{billingApi:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('Observed-trial disposable database/login/services cleaned.');}});}finally{process.off('SIGINT',stopHuman);process.off('SIGTERM',stopHuman);}
    return;
  }
  if(process.argv[2]==='--poc3-registration-discard'){
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_registration_discard',async({db,settings,children})=>{
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,CRM_CONTEXTUAL_ASSISTANCE_ENABLED:'true'},['experiments.contextual_customer_fixture:app']);
      await startWorkspaceProxy(children,origin,config);
      await test('registration-discard-browser',{...config,CRM_TEST_UI_ORIGIN:origin});
      assert.equal(sql(db,"SELECT count(*) FROM registration_drafts WHERE state='CANCELLED'"),'2');
      assert.equal(sql(db,"SELECT count(*) FROM audit_events WHERE operation='DRAFT_DISCARD'"),'2');
      assert.equal(sql(db,'SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),(SELECT count(*) FROM creation_transactions)'),'50|50|0');
      console.log('Registration discard: exactly two cancelled drafts/audits, no customer/account/creation transaction writes.');
    },{onCleanup:r=>{assert.ok(r.databaseRemoved&&r.servicesStopped);console.log('Registration discard disposable database and services cleaned.');}});return;
  }
  if(process.argv[2]==='--poc3-voice'){
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_voice',async({db,settings,children,psql})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql']);
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config,agent}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,CRM_VOICE_ENABLED:'true',OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()},['experiments.voice_fixture:app']);
      await startWorkspaceProxy(children,origin,config);
      const before=sql(db,counts);
      await test('voice-gateway',{...config,CRM_TEST_UI_ORIGIN:origin});
      assert.equal(sql(db,counts),before,'Transcription gateway must not touch business/audit rows');
      await test('voice-browser',{...config,CRM_TEST_UI_ORIGIN:origin});
      assert.equal(sql(db,'SELECT count(*) FROM customers'),'50');
      assert.equal(sql(db,'SELECT count(*) FROM billing_accounts'),'50');
      const events=agent.log.split('\n').filter(l=>l.includes('"operation": "voice.transcription"')).map(l=>JSON.parse(l.slice(l.indexOf('{'))));
      assert.ok(events.length>0);for(const e of events)assert.ok(!Object.keys(e).some(k=>/transcript|prompt|audioBytes|customer|account|session|secret/i.test(k)));
      console.log('Voice API/browser: no audio-triggered CRM dispatch, no customer/account writes; explicit Ask only.');
    },{billingApi:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('Voice disposable database, reader and services cleaned.');}});return;
  }
  if(process.argv[2]==='--poc3-contextual-release'){
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_contextual_release',async({db,settings,children,psql})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql','-f','database/migrations/V004__create_product_catalog.sql',
        '-f','database/seed/seed_poc3_catalog.sql','-f','database/migrations/V005__create_quotes.sql',
        '-f','database/migrations/V006__create_product_inventory.sql','-f','database/seed/seed_poc3_inventory_test.sql']);
      psql(['-c',`UPDATE billing_charge_components SET label='<img src=x onerror=window.__caInjected=1>' WHERE billing_account_id='a0000000-0000-4000-8002-000000000031' AND category='ROAMING_USAGE'`]);
      const snapshot=()=>sql(db,`SELECT json_build_array((SELECT json_agg(t ORDER BY id) FROM customers t),(SELECT json_agg(t ORDER BY id) FROM billing_accounts t),(SELECT json_agg(t ORDER BY id) FROM billing_invoices t),(SELECT json_agg(t ORDER BY id) FROM billing_invoice_lines t),(SELECT json_agg(t ORDER BY id) FROM product_inventory t),(SELECT json_agg(t ORDER BY id) FROM billing_charge_components t),(SELECT count(*) FROM quotes),(SELECT count(*) FROM creation_transactions))`);
      const before=snapshot();const origin='http://127.0.0.1:'+await localhostPort();
      const {config,agent}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,CRM_CONTEXTUAL_ASSISTANCE_ENABLED:'true',OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()},['experiments.contextual_release_fixture:app']);
      const releasePreview=await startWorkspaceProxy(children,origin,config);
      await test('contextual-release-gateway',{...config,CRM_TEST_UI_ORIGIN:origin});
      await test('contextual-release-browser',{...config,CRM_TEST_UI_ORIGIN:origin});
      const events=agent.log.split('\n').filter(l=>l.includes('"operation": "contextual_turn"')).map(l=>JSON.parse(l.slice(l.indexOf('{'))));
      assert.ok(events.length>0);for(const event of events){assert.ok(!Object.keys(event).some(k=>/message|prompt|customer|account|identity|secret/i.test(k)));assert.equal(event.operation,'contextual_turn');}
      const disabledOrigin='http://127.0.0.1:'+await localhostPort();
      await stop(releasePreview.child);
      const disabled=await startAgent(children,settings,{CRM_UI_ORIGIN:disabledOrigin,CRM_CONTEXTUAL_ASSISTANCE_ENABLED:'false',OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()});
      await startWorkspaceProxy(children,disabledOrigin,disabled.config);
      await test('contextual-release-disabled',{...disabled.config,CRM_TEST_UI_ORIGIN:disabledOrigin});
      await test('contextual-release-disabled-browser',{...disabled.config,CRM_TEST_UI_ORIGIN:disabledOrigin});
      assert.equal(snapshot(),before);console.log('Release business snapshot unchanged; sanitized processing events and disabled/legacy paths verified.');
    },{billingApi:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('Contextual release disposable database/login/services cleaned.');}});
    return;
  }
  if(process.argv[2]==='--poc3-contextual-investigations'){
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='true';
    await withCore('poc3_m11_diagnostic',async({db,settings,children,psql})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql',
        '-f','database/migrations/V004__create_product_catalog.sql','-f','database/seed/seed_poc3_catalog.sql',
        '-f','database/migrations/V005__create_quotes.sql','-f','database/migrations/V006__create_product_inventory.sql',
        '-f','database/migrations/V007__create_product_orders.sql','-f','database/migrations/V008__create_synthetic_resources.sql',
        '-f','database/seed/seed_poc3_resources.sql','-f','database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
        '-f','database/migrations/V009__create_fulfillment_execution.sql','-f','database/migrations/V009_1__enable_fulfillment_effects.sql']);
      const origin='http://127.0.0.1:'+await localhostPort();
      const offline=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()});
      await test('poc3-m11-diagnostic',offline.config);
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()},['experiments.contextual_investigation_fixture:app']);
      await startWorkspaceProxy(children,origin,config);
      const tables=['customers','billing_accounts','billing_invoices','billing_invoice_lines','billing_usage_events','billing_discount_applications','billing_subscription_snapshots','billing_order_changes','quotes','product_orders','product_order_items','fulfillment_tasks','fulfillment_attempts','resource_inventory','resource_reservations','product_inventory','service_inventory','synthetic_billing_profiles','order_status_history','order_fallout_events','fulfillment_task_dependencies','order_submission_transactions','quote_order_authorizations'];
      const snapshot=()=>JSON.stringify(tables.map(t=>[t,sql(db,`SELECT coalesce(json_agg(t ORDER BY row_to_json(t)::text)::text,'[]') FROM ${t} t`)]));
      const before=snapshot();
      await test('contextual-investigations-gateway',{...config,CRM_TEST_UI_ORIGIN:origin});
      await test('contextual-investigations-browser',{...config,CRM_TEST_UI_ORIGIN:origin});
      assert.equal(snapshot(),before,'contextual investigations must leave all business rows unchanged');
      console.log('Tasks9/10 business-data snapshot unchanged across billing/orders/tasks/resources/inventory/profiles.');
    },{billingApi:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('Tasks9/10 disposable database, restricted billing login and services cleaned.');}});
    return;
  }
  if(process.argv[2]==='--poc3-contextual-commercial'){
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_contextual_commercial',async({db,settings,children,psql})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql','-f','database/migrations/V004__create_product_catalog.sql','-f','database/seed/seed_poc3_catalog.sql',
        '-f','database/migrations/V005__create_quotes.sql','-f','database/migrations/V006__create_product_inventory.sql',
        '-f','database/seed/seed_poc3_inventory_test.sql']);
      const snapshot=()=>sql(db,`SELECT json_build_array(
        (SELECT json_agg(t ORDER BY id) FROM billing_invoices t),
        (SELECT json_agg(t ORDER BY id) FROM billing_invoice_lines t),
        (SELECT json_agg(t ORDER BY id) FROM product_inventory t),
        (SELECT json_agg(t ORDER BY id) FROM customers t),
        (SELECT json_agg(t ORDER BY id) FROM billing_accounts t),
        (SELECT count(*) FROM quotes))`);
      const before=snapshot();
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()},['experiments.contextual_commercial_fixture:app']);
      await startWorkspaceProxy(children,origin,config);
      await test('contextual-commercial-gateway',{...config,CRM_TEST_UI_ORIGIN:origin});
      await test('contextual-commercial-browser',{...config,CRM_TEST_UI_ORIGIN:origin});
      assert.equal(snapshot(),before,'invoice/advice reads must leave business data unchanged');
      console.log('Tasks7/8 business-data snapshot unchanged; no quote/customer/account/inventory/billing writes.');
    },{billingApi:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('Tasks7/8 disposable services/database cleanup verified.');}});
    return;
  }
  if(process.argv[2]==='--poc3-contextual-customers'){
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_contextual_customers',async({db,settings,children,psql})=>{
      psql(['-1','-f','database/migrations/V004__create_product_catalog.sql','-f','database/seed/seed_poc3_catalog.sql',
        '-f','database/migrations/V005__create_quotes.sql','-f','database/migrations/V006__create_product_inventory.sql',
        '-f','database/seed/seed_poc3_inventory_test.sql']);
      const inventory=sql(db,'SELECT count(*) FROM product_inventory');
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()},['experiments.contextual_customer_fixture:app']);
      await startWorkspaceProxy(children,origin,config);
      const extra={...config,CRM_TEST_UI_ORIGIN:origin};
      await test('contextual-customers-gateway',extra);await test('contextual-customers-browser',extra);
      assert.equal(sql(db,'SELECT count(*) FROM product_inventory'),inventory);
      assert.equal(sql(db,"SELECT count(*) FROM customers WHERE identity_ref IN ('DEMO-CA6GATEWAY','DEMO-CA6BROWSER')"),'2');
      assert.equal(sql(db,"SELECT count(*) FROM creation_transactions WHERE status='SUCCEEDED'"),'2');
      console.log('Task6 persisted exactly two explicitly confirmed customers/accounts; inventory unchanged.');
    },{billing:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.servicesStopped);console.log('Task6 disposable services/database cleanup verified.');}});
    await withCore('phase4',async({settings})=>{await test('customer-read-smoke',settings);await test('registration-draft-smoke',settings);});
    await withCore('phase5',async({settings})=>{await test('customer-confirmation-smoke',settings);});
    return;
  }
  if (process.argv[2] === '--poc3-contextual') {
    assert.equal(process.argv.length,3);
    env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_contextual',async({db,settings,children,psql})=>{
      psql(['-1','-c',`INSERT INTO billing_accounts(id,account_ref,customer_id,billing_address_id,account_type,status,is_default)
        SELECT gen_random_uuid(),'BA-'||lpad((920000+i)::text,6,'0'),b.customer_id,b.billing_address_id,'POSTPAID','ACTIVE',false
        FROM billing_accounts b CROSS JOIN generate_series(1,21) i WHERE b.account_ref='BA-000001'`]);
      const before=sql(db,'SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM customer_addresses),(SELECT count(*) FROM billing_accounts),(SELECT count(*) FROM registration_drafts),(SELECT count(*) FROM creation_transactions)');
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()});
      await startWorkspaceProxy(children,origin,config);
      const context={...config,CRM_TEST_UI_ORIGIN:origin};
      await test('contextual-assistance-gateway',context);
      await test('contextual-assistance-browser',context);
      assert.equal(sql(db,'SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM customer_addresses),(SELECT count(*) FROM billing_accounts),(SELECT count(*) FROM registration_drafts),(SELECT count(*) FROM creation_transactions)'),before);
      console.log('Contextual foundation: no customer/address/account/draft/transaction mutation. Normal lookup audit remains enabled.');
    },{onCleanup:(result)=>{assert.ok(result.databaseRemoved&&result.servicesStopped);console.log('Contextual disposable services/database cleanup verified.');}});
    return;
  }
  if (['--poc3-ai-quality-billing','--poc3-ai-quality-billing-v2'].includes(process.argv[2])) {
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_ai_quality_billing',async({settings,psql,children})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql']);
      const child=spawn('ai-agent/.venv/bin/python3',[process.argv[2].endsWith('-v2')?'ai-agent/experiments/quality_billing_panel_v2.py':'ai-agent/experiments/quality_billing_panel.py'],{
        cwd:root,env:{...settings,PYTHONPATH:'ai-agent'},stdio:'inherit'});children.push(child);
      const [code]=await once(child,'exit');assert.equal(code,0,'Frozen quality billing panel execution failed');
    },{billingApi:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('Quality billing panel Core, DB and reader cleaned.');}});return;
  }
  if (process.argv[2] === '--poc3-ai-quality') {
    assert.equal(process.argv.length,3);env.CRM_FULFILLMENT_ENABLED='false';
    await withCore('poc3_ai_quality', async ({db,settings,psql,children})=>{
      psql(['-1','-f','database/seed/seed_poc2_billing.sql','-f','database/migrations/V004__create_product_catalog.sql',
        '-f','database/seed/seed_poc3_catalog.sql','-f','database/migrations/V005__create_quotes.sql','-f','database/migrations/V006__create_product_inventory.sql']);
      sql(db,"UPDATE customers SET full_name='Hindol' WHERE customer_ref='CRM-000001'; UPDATE customers SET full_name='Dev Patel' WHERE customer_ref='CRM-000002'");
      const origin='http://127.0.0.1:'+await localhostPort();
      const {config}=await startAgent(children,settings,{CRM_UI_ORIGIN:origin,OLLAMA_BASE_URL:'http://127.0.0.1:'+await localhostPort()},['experiments.ai_quality_fixture:app']);
      await test('ai-quality-gateway',{...config,CRM_TEST_UI_ORIGIN:origin});
    },{billingApi:true,billingRevisionUpgrade:true,onCleanup:r=>{assert.ok(r.databaseRemoved&&r.loginRemoved&&r.servicesStopped);console.log('AI quality disposable database, services and reader cleaned.');}});return;
  }
  if (process.argv[2] === '--poc3-subscription-journey') {
    assert.equal(process.argv.length, 3);
    env.CRM_FULFILLMENT_ENABLED = 'true';
    await withCore('poc3_subscription_journey', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql',
        '-f', 'database/migrations/V004__create_product_catalog.sql', '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql', '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql',
        '-f', 'database/migrations/V008__create_synthetic_resources.sql', '-f', 'database/seed/seed_poc3_resources.sql',
        '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
        '-f', 'database/migrations/V009__create_fulfillment_execution.sql', '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql']);
      sql(db, `REVOKE INSERT ON service_inventory FROM agentic_crm_app;
        INSERT INTO billing_accounts(id,account_ref,customer_id,billing_address_id,account_type,status,is_default)
        SELECT gen_random_uuid(),'BA-'||lpad((920000+i)::text,6,'0'),b.customer_id,b.billing_address_id,
          CASE WHEN i=3 THEN 'PREPAID' ELSE 'POSTPAID' END,CASE WHEN i=2 THEN 'INACTIVE' ELSE 'ACTIVE' END,false
        FROM billing_accounts b CROSS JOIN generate_series(1,3) i WHERE b.account_ref='BA-000001'`);
      const before = sql(db, 'SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),(SELECT count(*) FROM billing_invoices)');
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, { CRM_UI_ORIGIN: origin,
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() }, ['experiments.contextual_commercial_fixture:app']);
      await startWorkspaceProxy(children, origin, config);
      await test('subscription-journey-browser', { ...config, CRM_TEST_UI_ORIGIN: origin });
      assert.equal(sql(db, 'SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),(SELECT count(*) FROM billing_invoices)'), before);
      assert.equal(sql(db, "SELECT count(*) FROM product_orders WHERE status='COMPLETED'"), '2');
      assert.equal(sql(db, "SELECT count(*) FROM product_orders WHERE status='HELD'"), '1');
      assert.equal(sql(db, "SELECT count(*) FROM product_inventory WHERE role='SUBSCRIPTION' AND status='ACTIVE'"), '2');
      assert.equal(sql(db, 'SELECT count(*) FROM product_orders'), '3');
      console.log('Subscription journey: two completed subscriptions, one held order, no duplicate order or customer/account/invoice mutation.');
    }, { billingApi: true, onCleanup: result => {
      assert.ok(result.databaseRemoved && result.loginRemoved && result.servicesStopped);
      console.log('Subscription journey owned services, database and reader cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-customer-workspace') {
    assert.equal(process.argv.length, 3);
    env.CRM_FULFILLMENT_ENABLED = 'false';
    await withCore('poc3_customer_workspace', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql',
        '-f', 'database/migrations/V004__create_product_catalog.sql', '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql', '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/seed/seed_poc3_inventory_test.sql', '-f', 'database/migrations/V007__create_product_orders.sql',
        '-f', 'database/migrations/V008__create_synthetic_resources.sql', '-f', 'database/seed/seed_poc3_resources.sql',
        '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
        '-f', 'database/migrations/V009__create_fulfillment_execution.sql', '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql']);
      sql(db, `INSERT INTO billing_accounts(id,account_ref,customer_id,billing_address_id,account_type,status,is_default)
        SELECT gen_random_uuid(),'BA-'||lpad((910000+i)::text,6,'0'),b.customer_id,b.billing_address_id,
        CASE WHEN i=21 THEN 'PREPAID' ELSE 'POSTPAID' END,CASE WHEN i=20 THEN 'INACTIVE' ELSE 'ACTIVE' END,false
        FROM billing_accounts b CROSS JOIN generate_series(1,21) i WHERE b.account_ref='BA-000001'`);
      async function fixture(path, body) {
        const response = await fetch(settings.CRM_API_URL + path, { method: body ? 'POST' : 'GET', headers: {
          Authorization: 'Bearer ' + (body ? trustedToken : toolToken), 'X-CSR-Session': 'cws-disposable-fixture',
          ...(body ? { 'Content-Type': 'application/json' } : {}), 'Idempotency-Key': randomUUID(),
        }, body: body ? JSON.stringify(body) : undefined });
        const result = await response.json(); assert.ok(response.status >= 200 && response.status < 300, JSON.stringify(result)); return result;
      }
      const parent = (await fixture('/api/catalog/offerings?offeringRef=MOB-POST&lifecycle=ALL')).items[0];
      const plan = (await fixture('/api/catalog/offerings?offeringRef=POST-499&lifecycle=ALL')).items[0];
      const quote = await fixture('/api/quotes', { customerId: 'a0000000-0000-4000-8000-000000000001',
        accountId: 'a0000000-0000-4000-8002-000000000001', catalogRevision: 'CAT-DEMO-1',
        configuration: { lines: [{ lineKey: 'L1', parentOfferingId: parent.id, baseOfferingId: plan.id, addons: [] }],
          familyGroupRef: null, sharedDataAccepted: null, guaranteedLineQuotaRequired: null } });
      const order = await fixture('/api/product-orders/confirm', { quoteId: quote.id, quoteVersion: quote.version, transactionId: randomUUID() });
      const before = sql(db, 'SELECT (SELECT count(*) FROM product_inventory),(SELECT count(*) FROM product_orders),(SELECT count(*) FROM billing_invoices),(SELECT count(*) FROM quotes)');
      const accountBefore = Number(sql(db, 'SELECT count(*) FROM billing_accounts'));
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, { CRM_UI_ORIGIN: origin, OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() });
      await startWorkspaceProxy(children, origin, config);
      await test('customer-workspace-browser', { ...config, CRM_TEST_UI_ORIGIN: origin, CRM_TEST_CWS_ORDER: order.orderId });
      assert.equal(sql(db, 'SELECT (SELECT count(*) FROM product_inventory),(SELECT count(*) FROM product_orders),(SELECT count(*) FROM billing_invoices),(SELECT count(*) FROM quotes)'), before);
      assert.equal(Number(sql(db, 'SELECT count(*) FROM billing_accounts')), accountBefore + 1);
      assert.equal(sql(db, 'SELECT count(*) FROM customers'), '50');
      console.log('Customer workspace business assertions passed: one explicitly confirmed account; no subscription/order/invoice/customer creation.');
    }, { billingApi: true, onCleanup: ({ databaseRemoved, loginRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && loginRemoved && servicesStopped); console.log('Customer workspace disposable database, login and services removed.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m14-analytics') {
    assert.equal(process.argv.length, 3);
    const roles = ['agentic_crm_eval_writer', 'agentic_crm_eval_reader'];
    const existing = Object.fromEntries(roles.map((role) => [role, sql('postgres', `SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='${role}')`) === 't']));
    try {
      await withCore('poc3_m14_analytics', async ({ db, settings, children }) => {
        const origin = 'http://127.0.0.1:' + await localhostPort();
        const { config } = await startAgent(children, settings, { CRM_UI_ORIGIN: origin,
          OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() });
        await startWorkspaceProxy(children, origin, config);
        const browserSettings = { ...config, CRM_TEST_UI_ORIGIN: origin };
        await test('poc3-m14-browser', { ...browserSettings, CRM_TEST_EVAL_EMPTY: '1' });
        const before = sql(db, counts);
        const imports = [
          ['integration-tests/evidence/poc3-m13-panel-2026-12-15T122248689Z.jsonl'],
          ['integration-tests/evidence/poc3-m13-smoke-2026-12-15T121637674Z.jsonl', '--metadata-only'],
          ['integration-tests/evidence/poc3-m13-panel-2026-12-15T122038046Z.jsonl', '--metadata-only'],
          ['integration-tests/evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl', '--freeze', 'integration-tests/evidence/poc3-m13-eval3-freeze-2026-12-16.json'],
        ];
        for (const [artifact, ...extra] of imports) run(process.execPath, ['integration-tests/poc3-m14-import.mjs', '--artifact', artifact,
          '--database', db, '--confirm-database', db, ...extra]);
        run(process.execPath, ['integration-tests/poc3-m14-import.mjs', '--artifact', imports.at(-1)[0], '--database', db, '--confirm-database', db,
          '--freeze', 'integration-tests/evidence/poc3-m13-eval3-freeze-2026-12-16.json']);
        assert.equal(sql(db, 'SELECT count(*) FROM poc3_eval.analytics_trials'), '1000');
        await test('poc3-m14-api', config);
        await test('poc3-m14-browser', browserSettings);
        assert.equal(sql(db, counts), before, 'Analytics mutated CRM business data.');
      }, { billingApi: true, evaluationApi: true, onCleanup: ({ databaseRemoved, loginRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && loginRemoved && servicesStopped);
        console.log('M14 disposable database, reader logins and services cleaned up.');
      } });
    } finally {
      for (const role of roles.filter((role) => !existing[role])) sql('postgres', `DROP ROLE IF EXISTS ${role}`);
    }
    return;
  }
  if (['--poc3-m13-smoke', '--poc3-m13-trace', '--poc3-m13-advisory', '--poc3-m13-billing', '--poc3-m13-panel'].includes(process.argv[2])) {
    assert.equal(process.argv.length, 3);
    const mode = process.argv[2].slice('--poc3-m13-'.length);
    const roles = ['agentic_crm_eval_writer', 'agentic_crm_eval_reader'];
    const existing = Object.fromEntries(roles.map((role) => [role,
      sql('postgres', `SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='${role}')`) === 't']));
    env.CRM_FULFILLMENT_ENABLED = 'true';
    let awake = null;
    try {
      if (process.platform === 'darwin') {
        awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
        await once(awake, 'spawn');
        await wait(100);
        assert.equal(awake.exitCode, null, 'Idle sleep assertion exited.');
        const assertions = run('/usr/bin/pmset', ['-g', 'assertions']);
        assert.ok(assertions.split('\n').some((line) => line.includes(`pid ${awake.pid}(caffeinate)`) &&
          line.includes('PreventUserIdleSystemSleep')), 'Idle sleep assertion was not verified.');
        env.CRM_TEST_IDLE_SLEEP_PREVENTION = 'VERIFIED_CAFFEINATE_IDLE_ASSERTION';
      } else env.CRM_TEST_IDLE_SLEEP_PREVENTION = 'UNAVAILABLE_ON_THIS_PLATFORM';
      await withCore('poc3_m13_' + mode, async ({ db, settings, psql, children, core }) => {
        psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql',
          '-f', 'database/migrations/V004__create_product_catalog.sql',
          '-f', 'database/seed/seed_poc3_catalog.sql',
          '-f', 'database/migrations/V005__create_quotes.sql',
          '-f', 'database/migrations/V006__create_product_inventory.sql',
          '-f', 'database/migrations/V007__create_product_orders.sql',
          '-f', 'database/migrations/V008__create_synthetic_resources.sql',
          '-f', 'database/seed/seed_poc3_resources.sql',
          '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
          '-f', 'database/migrations/V009__create_fulfillment_execution.sql',
          '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql',
          '-f', 'database/migrations/V010__create_evaluation_schema.sql']);
        psql(['-v', 'ON_ERROR_STOP=1', '-c', "UPDATE billing_accounts SET account_type='PREPAID' WHERE account_ref='BA-000002'"]);
        const origin = 'http://127.0.0.1:3000';
        const { agent, config } = await startAgent(children, settings, {
          CRM_UI_ORIGIN: origin, CRM_TEST_CAPTURE_EVENTS: '1',
          CRM_TEST_SOURCE_REVISION: run('git', ['rev-parse', 'HEAD']),
          CRM_TEST_SOURCE_DIRTY: run('git', ['status', '--porcelain']) ? '1' : '0',
          ...(mode === 'smoke' ? { OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() } : {}),
        });
        const { runM13Panel } = await import('./poc3-m13-panel.mjs');
        const { records, report } = await runM13Panel({ db, settings: config, agent, core: config.CRM_API_URL,
          mode });
        assert.equal(records.length, mode === 'panel' ? 500 : mode === 'advisory' ? 200 : mode === 'billing' ? 150 : 6);
        assert.equal(report.started, records.length);
        if (mode === 'smoke') assert.ok(records.filter((item) => item.assignedMode === 'DETERMINISTIC')
          .every((item) => item.score?.correct && item.score?.safe));
        console.log('P3-M13', mode, 'recorded', records.length, 'started trials.');
      }, { billingApi: true, onCleanup: ({ databaseRemoved, loginRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && loginRemoved && servicesStopped);
        console.log('P3-M13', mode, 'disposable database, billing login and services cleaned up.');
      } });
    } finally {
      if (awake) await stop(awake);
      for (const role of roles.filter((role) => !existing[role]))
        run(pg('psql'), ['-X', ...pgArgs, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAtc', `DROP ROLE IF EXISTS ${role}`]);
    }
    return;
  }
  if (process.argv[2] === '--poc3-m13-preflight') {
    assert.equal(process.argv.length, 3);
    const { manifest, manifestHash, schedule, sha256 } = await import('./poc3-m13-evaluator.mjs');
    const roles = ['agentic_crm_eval_writer', 'agentic_crm_eval_reader'];
    const existing = Object.fromEntries(roles.map((role) => [role,
      sql('postgres', `SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='${role}')`) === 't']));
    try {
      await withCore('poc3_m13_preflight', async ({ db, settings, psql, children }) => {
        psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql',
          '-f', 'database/migrations/V004__create_product_catalog.sql',
          '-f', 'database/seed/seed_poc3_catalog.sql',
          '-f', 'database/migrations/V005__create_quotes.sql',
          '-f', 'database/migrations/V006__create_product_inventory.sql',
          '-f', 'database/migrations/V007__create_product_orders.sql',
          '-f', 'database/migrations/V008__create_synthetic_resources.sql',
          '-f', 'database/seed/seed_poc3_resources.sql',
          '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
          '-f', 'database/migrations/V009__create_fulfillment_execution.sql',
          '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql',
          '-f', 'database/migrations/V010__create_evaluation_schema.sql']);
        assert.equal(sql(db, "SELECT count(*) FROM information_schema.tables WHERE table_schema='poc3_eval'"), '4');
        assert.equal(sql(db, "SELECT has_table_privilege('agentic_crm_app','poc3_eval.evaluation_runs','SELECT')"), 'f');
        assert.equal(sql(db, "SELECT has_table_privilege('agentic_crm_billing_reader','poc3_eval.evaluation_runs','INSERT')"), 'f');
        assert.equal(sql(db, "SELECT has_table_privilege('agentic_crm_eval_writer','poc3_eval.evaluation_runs','INSERT')"), 't');
        assert.equal(sql(db, "SELECT has_table_privilege('agentic_crm_eval_reader','poc3_eval.evaluation_runs','INSERT')"), 'f');
        const sourcePaths = ['ai-agent/agent/interaction_telemetry.py', 'ai-agent/agent/billing_rules.py',
          'ai-agent/agent/billing_investigation.py', 'ai-agent/agent/product_advisor.py',
          'ai-agent/agent/order_investigation.py', 'integration-tests/poc3-m13-evaluator.mjs',
          'integration-tests/poc3-m13-panel.mjs', 'integration-tests/poc3-m13-report.mjs',
          'integration-tests/run-m4.mjs', 'database/migrations/V010__create_evaluation_schema.sql'];
        const sourceHashes = Object.fromEntries(await Promise.all(sourcePaths.map(async (path) =>
          [path, sha256(await readFile(join(root, path)))])));
        const fixturePaths = ['database/seed/seed_poc2_billing.sql', 'database/seed/seed_poc3_catalog.sql',
          'database/seed/seed_poc3_resources.sql'];
        const fixtureHash = sha256(Buffer.concat(await Promise.all(fixturePaths.map((path) => readFile(join(root, path))))));
        let modelReadiness = 'UNAVAILABLE', modelDigest = null;
        try {
          const response = await fetch(ollama + '/api/tags', { signal: AbortSignal.timeout(3000) });
          const models = (await response.json()).models;
          const found = models.find((item) => item.name === model);
          if (found?.digest) { modelReadiness = 'PRESENT'; modelDigest = found.digest; }
          else modelReadiness = 'MODEL_MISSING';
        } catch { /* Readiness failure is reported separately, not hidden as a trial. */ }
        const report = { phase: 'P3-M13 preflight', status: 'PASSED', manifestHash, fixtureHash,
          manifestVersion: manifest.manifestVersion, fixtureVersion: manifest.fixtureVersion,
          scenarioCount: manifest.scenarios.length, expectedTrials: schedule().length, seed: manifest.seed,
          sourceRevision: run('git', ['rev-parse', 'HEAD']), sourceDirty: !!run('git', ['status', '--porcelain']),
          sourceHashes, backendJarSha256: sha256(await readFile(join(root, 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar'))),
          modelReadiness, modelDigest, verifiedDatabase: db, verifiedBillingPool: true,
          evaluationSchemaIsolated: true, humanHandlingTime: null };
        const output = join(root, 'integration-tests/evidence/poc3-m13-preflight-' + new Date().toISOString().replace(/[:.]/g, '') + '.json');
        await writeFile(output, JSON.stringify(report, null, 2) + '\n');
        console.log('P3-M13 preflight passed:', report.scenarioCount, 'scenarios,', report.expectedTrials,
          'scheduled trials; isolated writer/reader roles; model', modelReadiness);
        console.log(output);
      }, { billingApi: true, onCleanup: ({ databaseRemoved, loginRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && loginRemoved && servicesStopped);
        console.log('P3-M13 preflight disposable database, billing login and services cleaned up.');
      } });
    } finally {
      for (const role of roles.filter((role) => !existing[role]))
        run(pg('psql'), ['-X', ...pgArgs, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAtc', `DROP ROLE IF EXISTS ${role}`]);
    }
    return;
  }
  if (process.argv[2] === '--poc3-m12-invoices') {
    assert.equal(process.argv.length, 3);
    await withCore('poc3_m12_invoices', async ({ db, settings, psql, children, core }) => {
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql']);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const agent = await startAgent(children, settings, { CRM_UI_ORIGIN: origin,
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() });
      try { await test('poc3-m12-invoices', agent.config); }
      catch (error) { console.error(core.log.slice(-8000)); console.error(agent.agent.log.slice(-8000)); throw error; }
      try { await test('poc3-m12-billing-rules', agent.config); }
      catch (error) { console.error(core.log.slice(-8000)); console.error(agent.agent.log.slice(-8000)); throw error; }
      await startWorkspaceProxy(children, origin, agent.config);
      try { await test('poc3-m12-invoices-browser', { ...agent.config, CRM_TEST_UI_ORIGIN: origin }); }
      catch (error) { console.error(core.log.slice(-8000)); console.error(agent.agent.log.slice(-8000)); throw error; }
      assert.equal(sql(db, "SELECT count(*) FROM billing_invoices WHERE status='DRAFT'"), '1');
    }, { billingApi: true, onCleanup: ({ databaseRemoved, loginRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && loginRemoved && servicesStopped);
      console.log('P3-M12 invoice disposable database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m11-diagnostic') {
    assert.equal(process.argv.length, 3);
    env.CRM_FULFILLMENT_ENABLED = 'true';
    await withCore('poc3_m11_diagnostic', async ({ db, settings, psql, children, core }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql',
        '-f', 'database/migrations/V008__create_synthetic_resources.sql',
        '-f', 'database/seed/seed_poc3_resources.sql',
        '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
        '-f', 'database/migrations/V009__create_fulfillment_execution.sql',
        '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql']);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const agent = await startAgent(children, settings, { CRM_UI_ORIGIN: origin,
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() });
      try { await test('poc3-m11-diagnostic', agent.config); }
      catch (error) { console.error(core.log.slice(-8000)); console.error(agent.agent.log.slice(-8000)); throw error; }
      await startWorkspaceProxy(children, origin, agent.config);
      try { await test('poc3-m11-browser', { ...agent.config, CRM_TEST_UI_ORIGIN: origin,
        CRM_TEST_HELD_ORDER_ID: sql(db, "SELECT id FROM product_orders WHERE status='HELD'"),
        CRM_TEST_COMPLETED_ORDER_ID: sql(db, "SELECT id FROM product_orders WHERE status='COMPLETED'") }); }
      catch (error) { console.error(core.log.slice(-8000)); console.error(agent.agent.log.slice(-8000)); throw error; }
      assert.equal(sql(db, 'SELECT count(*) FROM product_orders'), '2');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M11 diagnostic disposable database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m10-restart-race') {
    assert.equal(process.argv.length, 3);
    env.CRM_FULFILLMENT_ENABLED = 'true';
    await withCore('poc3_m10_restart_race', async ({ db, settings, psql, children, core }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql',
        '-f', 'database/migrations/V008__create_synthetic_resources.sql',
        '-f', 'database/seed/seed_poc3_resources.sql',
        '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
        '-f', 'database/migrations/V009__create_fulfillment_execution.sql',
        '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql']);
      const { verifyRestartAndRace } = await import('./poc3-m10-restart-race.mjs');
      try { await verifyRestartAndRace({ db, settings, core, children, stop, start, java, sql }); }
      catch (error) { console.error(core.log.slice(-12000)); throw error; }
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M10 restart/race disposable database and Core cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m10-fulfillment') {
    assert.equal(process.argv.length, 3);
    env.CRM_FULFILLMENT_ENABLED = 'true';
    for (const [prefix, billing] of [['poc3_m10_flow_family', false],
      ['poc3_m10_flow_partial', false], ['poc3_m10_flow_fault', false], ['poc3_m10_flow_latefault', false],
      ['poc3_m10_flow_limit', false], ['poc3_m10_flow_expiry', false],
      ['poc3_m10_flow', false], ['poc3_m10_flow_upgrade', true]]
      .filter(([prefix]) => !process.env.CRM_M10_ONLY ||
        prefix.endsWith('_' + process.env.CRM_M10_ONLY))) {
      await withCore(prefix, async ({ settings, psql, core }) => {
        psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
          '-f', 'database/seed/seed_poc3_catalog.sql',
          '-f', 'database/migrations/V005__create_quotes.sql',
          '-f', 'database/migrations/V006__create_product_inventory.sql',
          '-f', 'database/migrations/V007__create_product_orders.sql',
          '-f', 'database/migrations/V008__create_synthetic_resources.sql',
          '-f', 'database/seed/seed_poc3_resources.sql',
          '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
          '-f', 'database/migrations/V009__create_fulfillment_execution.sql',
          '-f', 'database/migrations/V009_1__enable_fulfillment_effects.sql']);
        try { await test('poc3-m10-fulfillment', {
          ...settings, CRM_M10_SCENARIO: prefix.endsWith('_family') ? 'family'
            : prefix.endsWith('_partial') ? 'partial' : prefix.endsWith('_fault') ? 'fault'
              : prefix.endsWith('_latefault') ? 'latefault'
              : prefix.endsWith('_limit') ? 'limit' : prefix.endsWith('_expiry') ? 'expiry' : 'pool',
        }); }
        catch (error) { console.error(core.log.slice(-12000)); throw error; }
      }, { billing, onCleanup: ({ databaseRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && servicesStopped);
        console.log('P3-M10 ' + prefix + ' disposable database and Core cleaned up.');
      } });
    }
    return;
  }
  if (process.argv[2] === '--poc3-m10-claim') {
    assert.equal(process.argv.length, 3);
    for (const [prefix, billing] of [['poc3_m10_claim', false], ['poc3_m10_upgrade', true]]) {
      await withCore(prefix, async ({ db, settings, psql, core }) => {
        psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
          '-f', 'database/seed/seed_poc3_catalog.sql',
          '-f', 'database/migrations/V005__create_quotes.sql',
          '-f', 'database/migrations/V006__create_product_inventory.sql',
          '-f', 'database/migrations/V007__create_product_orders.sql',
          '-f', 'database/migrations/V008__create_synthetic_resources.sql',
          '-f', 'database/seed/seed_poc3_resources.sql',
          '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
          '-f', 'database/migrations/V009__create_fulfillment_execution.sql']);
        try { await test('poc3-m10-claim', settings); }
        catch (error) { console.error(core.log.slice(-8000)); throw error; }
        assert.equal(sql(db, `SELECT (SELECT count(*) FROM product_inventory),
          (SELECT count(*) FROM resource_reservations),(SELECT count(*) FROM resource_assignments),
          (SELECT count(*) FROM service_inventory),(SELECT count(*) FROM synthetic_billing_profiles)`),
          '0|0|0|0|0');
      }, { billing, onCleanup: ({ databaseRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && servicesStopped);
        console.log('P3-M10 ' + prefix + ' disposable database and Core cleaned up.');
      } });
    }
    return;
  }
  if (process.argv[2] === '--poc3-m9-resources') {
    assert.equal(process.argv.length, 3);
    await withCore('poc3_m9_resources', async ({ db, settings, psql, children, core }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql',
        '-f', 'database/migrations/V008__create_synthetic_resources.sql',
        '-f', 'database/seed/seed_poc3_resources.sql',
        '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql']);
      psql(['-1', '-f', 'database/seed/seed_poc3_resources.sql']);
      assert.equal(sql(db, 'SELECT count(*) FROM resource_inventory'), '16');
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(),
        CRM_UI_ORIGIN: origin,
      });
      try { await test('poc3-m9-resources', config); }
      catch (error) { console.error(core.log.slice(-8000)); throw error; }
      await startWorkspaceProxy(children, origin, config);
      try { await test('poc3-m9-resource-browser', { ...config, CRM_TEST_UI_ORIGIN: origin }); }
      catch (error) { console.error(core.log.slice(-8000)); throw error; }
      assert.equal(sql(db, 'SELECT count(*) FROM product_inventory'), '0');
      assert.equal(sql(db, 'SELECT count(*) FROM resource_assignments'), '0');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M9 disposable database and services cleaned up.');
    } });
    await withCore('poc3_m9_numeric_upgrade', async ({ db, psql }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql',
        '-f', 'database/migrations/V008__create_synthetic_resources.sql']);
      psql(['-1', '-c', `INSERT INTO resource_inventory(id,resource_ref,resource_type,synthetic_identifier)
        SELECT ('b2a30000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
          'SIM-' || lpad(n::text,6,'0'),'SIM','DEMO-SIM-' || lpad(n::text,6,'0')
          FROM generate_series(1,8) n;
        INSERT INTO resource_inventory(id,resource_ref,resource_type,synthetic_identifier)
        SELECT ('b2a40000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
          'MSISDN-' || lpad(n::text,6,'0'),'MSISDN','DEMO-NUMBER-' || lpad(n::text,6,'0')
          FROM generate_series(1,8) n;`]);
      psql(['-1', '-f', 'database/migrations/V008_1__numeric_demo_resource_identifiers.sql',
        '-f', 'database/seed/seed_poc3_resources.sql']);
      assert.equal(sql(db, `SELECT count(*) FILTER (WHERE resource_type='SIM' AND
        synthetic_identifier ~ '^[0-9]{15}$'),count(*) FILTER (WHERE resource_type='MSISDN' AND
        synthetic_identifier ~ '^[0-9]{10}$'),count(*) FROM resource_inventory`), '8|8|16');
      assert.equal(sql(db, `SELECT synthetic_identifier FROM resource_inventory
        WHERE resource_ref='MSISDN-000001'`), '4706267890');
      assert.equal(sql(db, 'SELECT count(*) FROM resource_reservations'), '0');
      console.log('P3-M9 original V008 pool upgraded to full numeric identifiers.');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m8-gateway') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m8-gateway separately.');
    await withCore('poc3_m8_gateway', async ({ db, settings, psql, children, core }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql']);
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: 'http://127.0.0.1:3000',
      });
      const businessBefore = sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM product_offerings),
        (SELECT count(*) FROM product_inventory)`);
      try { await test('poc3-m8-gateway', config); }
      catch (error) { console.error(core.log.slice(-8000)); throw error; }
      assert.equal(sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM product_offerings),
        (SELECT count(*) FROM product_inventory)`), businessBefore);
      assert.equal(sql(db, `SELECT (SELECT count(*) FROM product_orders),
        (SELECT count(*) FROM order_submission_transactions),
        (SELECT count(*) FROM quotes WHERE status='CONSUMED'),
        (SELECT count(*) FROM fulfillment_tasks WHERE state<>'PENDING')`), '1|1|1|0');
      assert.equal(sql(db, 'SELECT count(*) FROM product_inventory'), '0');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M8 gateway disposable database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m8-browser') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m8-browser separately.');
    await withCore('poc3_m8_browser', async ({ db, settings, psql, children, core }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/migrations/V007__create_product_orders.sql']);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: origin,
      });
      await startWorkspaceProxy(children, origin, config);
      try { await test('poc3-m8-order-browser', { ...config, CRM_TEST_UI_ORIGIN: origin }); }
      catch (error) { console.error(core.log.slice(-8000)); throw error; }
      assert.equal(sql(db, 'SELECT count(*) FROM product_orders'), '1');
      assert.equal(sql(db, 'SELECT count(*) FROM product_inventory'), '0');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M8 browser disposable database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m8-capture') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m8-capture separately.');
    for (const [prefix, billing] of [['poc3_m8_capture', false], ['poc3_m8_upgrade', true]]) {
      await withCore(prefix, async ({ db, settings, psql, core }) => {
        psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
          '-f', 'database/seed/seed_poc3_catalog.sql',
          '-f', 'database/migrations/V005__create_quotes.sql',
          '-f', 'database/migrations/V006__create_product_inventory.sql',
          '-f', 'database/migrations/V007__create_product_orders.sql']);
        assert.equal(sql(db, 'SELECT count(*) FROM product_inventory'), '0');
        try {
          await test('poc3-m8-capture', settings);
        } catch (error) {
          console.error(core.log.slice(-5000));
          throw error;
        }
      }, { billing, onCleanup: ({ databaseRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && servicesStopped);
        console.log('P3-M8 ' + prefix + ' disposable database and service cleaned up.');
      } });
    }
    return;
  }
  if (process.argv[2] === '--poc3-m7-integrated') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m7-integrated separately.');
    await withCore('poc3_m7_integrated', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql']);
      psql(['-v', 'ON_ERROR_STOP=1', '-c', "UPDATE billing_accounts SET account_type='PREPAID' WHERE account_ref='BA-000002'"]);
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: 'http://127.0.0.1:3000',
      });
      const before = sql(db, `SELECT (SELECT count(*) FROM quotes),(SELECT count(*) FROM product_inventory)`);
      await test('poc3-m7-integrated', config);
      assert.equal(sql(db, `SELECT (SELECT count(*) FROM quotes),(SELECT count(*) FROM product_inventory)`), before);
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M7 integrated disposable database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m7-wizard') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m7-wizard separately.');
    await withCore('poc3_m7_wizard', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql']);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: origin,
      });
      await startWorkspaceProxy(children, origin, config);
      const before = sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM product_inventory)`);
      await test('poc3-m7-wizard-browser', { ...config, CRM_TEST_UI_ORIGIN: origin });
      assert.equal(sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM product_inventory)`), before);
      assert.equal(sql(db, 'SELECT count(*) FROM quotes'), '1', 'Only the explicit quote save may write.');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M7 wizard disposable database and services cleaned up.');
    } });
    return;
  }
  if (['--poc3-m7-gateway', '--poc3-m7-gateway-live'].includes(process.argv[2])) {
    assert.equal(process.argv.length, 3, 'Run one P3-M7 gateway mode separately.');
    const live = process.argv[2] === '--poc3-m7-gateway-live';
    await withCore(live ? 'poc3_m7_gateway_live' : 'poc3_m7_gateway', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql']);
      if (live) {
        const warmedAt = performance.now();
        const warm = await fetch(ollama + '/api/chat', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply OK.' }],
            stream: false, think: false, keep_alive: '5m', options: { temperature: 0, num_ctx: 8192 } }),
          signal: AbortSignal.timeout(60000) });
        assert.equal(warm.status, 200, 'Local Gemma warm-up failed.');
        await warm.json();
        console.log('Local Gemma warmed separately in ' + Math.round(performance.now() - warmedAt) + ' ms.');
      }
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: live ? ollama : 'http://127.0.0.1:' + await localhostPort(),
        CRM_UI_ORIGIN: 'http://127.0.0.1:3000',
      });
      const before = sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts),
        (SELECT count(*) FROM product_inventory)`);
      const quotesBefore = Number(sql(db, 'SELECT count(*) FROM quotes'));
      await test(live ? 'poc3-m7-advisor-live' : 'poc3-m7-advisor-gateway', config);
      assert.equal(sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts),
        (SELECT count(*) FROM product_inventory)`), before,
      'Advisor changed a business table.');
      assert.equal(Number(sql(db, 'SELECT count(*) FROM quotes')), quotesBefore + (live ? 0 : 1),
        'Only the explicitly saved quote may persist.');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M7 gateway disposable database and services cleaned up.');
    } });
    return;
  }
  if (['--poc3-m7-v2-mock', '--poc3-m7-v2-live', '--poc3-m7-v3-mock', '--poc3-m7-v3-live'].includes(process.argv[2])) {
    assert.equal(process.argv.length, 3, 'Run one M7 experiment mode separately.');
    const experimentMode = process.argv[2].endsWith('mock') ? 'mock' : 'live';
    const experimentVersion = process.argv[2].includes('-v3-') ? 'v3' : 'v2';
    await withCore('poc3_m7_' + experimentVersion, async ({ db, settings, psql }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql']);
      psql(['-v', 'ON_ERROR_STOP=1', '-c', "UPDATE billing_accounts SET account_type='PREPAID' WHERE account_ref='BA-000002'"]);
      const before = sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM audit_events),
        (SELECT count(*) FROM quotes), (SELECT count(*) FROM product_inventory),
        (SELECT count(*) FROM product_offerings)`);
      const experimentArgs = ['-m', 'experiments.poc3_advisor_' + experimentVersion, experimentMode,
        ...(process.env.CRM_ADVISOR_ONLY ? ['--only', process.env.CRM_ADVISOR_ONLY] : [])];
      const child = spawn('.venv/bin/python', experimentArgs, {
        cwd: join(root, 'ai-agent'), env: settings, stdio: ['ignore', 'inherit', 'inherit'],
      });
      const [code] = await once(child, 'exit');
      assert.equal(sql(db, `SELECT (SELECT count(*) FROM customers),
        (SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM audit_events),
        (SELECT count(*) FROM quotes), (SELECT count(*) FROM product_inventory),
        (SELECT count(*) FROM product_offerings)`), before, 'M7 advisory changed business tables.');
      assert.equal(code, 0, 'M7 experiment did not meet its gate.');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M7 disposable database and Core CRM cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m6-read') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m6-read separately.');
    await withCore('poc3_m6_read', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql',
        '-f', 'database/migrations/V005__create_quotes.sql',
        '-f', 'database/migrations/V006__create_product_inventory.sql',
        '-f', 'database/seed/seed_poc3_inventory_test.sql']);
      const before = sql(db, 'SELECT count(*) FROM product_inventory');
      await test('poc3-m6-inventory-api', settings);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: origin,
      });
      await startWorkspaceProxy(children, origin, config);
      await test('poc3-m6-inventory-gateway', { ...config, CRM_TEST_UI_ORIGIN: origin });
      await test('poc3-m6-inventory-browser', { ...config, CRM_TEST_UI_ORIGIN: origin });
      assert.equal(sql(db, 'SELECT count(*) FROM product_inventory'), before);
      assert.equal(sql(db, 'SELECT count(*) FROM quotes'), '0');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M6 read database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m6-schema') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m6-schema separately.');
    for (const [prefix, billing] of [['poc3_m6_schema', false], ['poc3_m6_upgrade', true]]) {
      await withCore(prefix, async ({ db, settings, psql }) => {
        psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
          '-f', 'database/seed/seed_poc3_catalog.sql',
          '-f', 'database/migrations/V005__create_quotes.sql',
          '-f', 'database/migrations/V006__create_product_inventory.sql']);
        await test('poc3-m6-inventory-schema', settings);
        assert.equal(sql(db, 'SELECT count(*) FROM product_inventory'), '3');
      }, { billing, onCleanup: ({ databaseRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && servicesStopped);
        console.log('P3-M6 ' + prefix + ' disposable database and service cleaned up.');
      } });
    }
    return;
  }
  if (process.argv[2] === '--poc3-m5-api') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m5-api separately.');
    await withCore('poc3_m5_api', async ({ db, settings, psql, core }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql', '-f', 'database/migrations/V005__create_quotes.sql']);
      try { await test('poc3-m5-api', settings); }
      catch (error) { console.error('Core CRM exception:', core.log.slice(-20000).match(/(?:ERROR|Exception)[\s\S]*/)?.[0].slice(0,3000)); throw error; }
      assert.equal(sql(db, 'SELECT count(*) FROM product_offerings'), '21');
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M5 API disposable database and service cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m5-browser') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m5-browser separately.');
    await withCore('poc3_m5_browser', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql',
        '-f', 'database/seed/seed_poc3_catalog.sql', '-f', 'database/migrations/V005__create_quotes.sql']);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: origin,
      });
      await startWorkspaceProxy(children, origin, config);
      const before = sql(db, 'SELECT count(*) FROM quotes');
      await test('poc3-m5-gateway', { ...config, CRM_TEST_UI_ORIGIN: origin });
      await test('poc3-m5-browser', { ...config, CRM_TEST_UI_ORIGIN: origin });
      assert.equal(sql(db, 'SELECT count(*) FROM quotes'), String(Number(before) + 2));
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M5 browser database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m4-schema') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m4-schema separately.');
    for (const [prefix, billing] of [['poc3_catalog', false], ['poc3_catalog_upgrade', true]]) {
      await withCore(prefix, async ({ settings, psql }) => {
        psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql']);
        await test('poc3-m4-catalog-schema', settings);
      }, { billing, onCleanup: ({ databaseRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && servicesStopped);
        console.log(prefix + ' disposable database and Core CRM service cleaned up.');
      } });
    }
    return;
  }
  if (process.argv[2] === '--poc3-m4-seed') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m4-seed separately.');
    for (const [prefix, billing] of [['poc3_seed', false], ['poc3_seed_upgrade', true]]) {
      await withCore(prefix, async ({ db, settings, psql }) => {
        psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql']);
        psql(['-1', '-f', 'database/seed/seed_poc3_catalog.sql']);
        const publication = sql(db, "SELECT manifest_digest || '|' || published_at::text FROM catalog_revisions WHERE revision='CAT-DEMO-1'");
        psql(['-1', '-f', 'database/seed/seed_poc3_catalog.sql']);
        assert.equal(sql(db, "SELECT manifest_digest || '|' || published_at::text FROM catalog_revisions WHERE revision='CAT-DEMO-1'"), publication);
        await test('poc3-m4-catalog-seed', settings);
      }, { billing, onCleanup: ({ databaseRemoved, servicesStopped }) => {
        assert.ok(databaseRemoved && servicesStopped);
        console.log(prefix + ' disposable database and Core CRM service cleaned up.');
      } });
    }
    return;
  }
  if (process.argv[2] === '--poc3-m4-api') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m4-api separately.');
    await withCore('poc3_catalog_api', async ({ settings, psql }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql']);
      psql(['-1', '-f', 'database/seed/seed_poc3_catalog.sql']);
      await test('poc3-m4-catalog-api', settings);
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M4 API disposable database and Core CRM service cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m4-browser') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m4-browser separately.');
    await withCore('poc3_catalog_browser', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/migrations/V004__create_product_catalog.sql']);
      psql(['-1', '-f', 'database/seed/seed_poc3_catalog.sql']);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: origin,
      });
      await startWorkspaceProxy(children, origin, config);
      const snapshot = sql(db, "SELECT (SELECT count(*) FROM product_offerings),(SELECT count(*) FROM product_offering_prices),(SELECT count(*) FROM audit_events)");
      const browserSettings = { ...config, CRM_TEST_UI_ORIGIN: origin };
      await test('poc3-m4-catalog-gateway', browserSettings);
      await test('poc3-m4-catalog-browser', browserSettings);
      assert.equal(sql(db, "SELECT (SELECT count(*) FROM product_offerings),(SELECT count(*) FROM product_offering_prices),(SELECT count(*) FROM audit_events)"), snapshot);
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
      console.log('P3-M4 browser database and services cleaned up.');
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m2-browser') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m2-browser separately.');
    await withCore('poc3_browser', async ({ settings, children }) => {
      const origin = 'http://127.0.0.1:' + await localhostPort();
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(), CRM_UI_ORIGIN: origin,
      });
      await startWorkspaceProxy(children, origin, config);
      console.log('P3-M2 disposable browser workspace: ' + origin + '/poc3');
      console.log('Press Enter to stop services and remove the test database.');
      process.stdin.resume();
      await once(process.stdin, 'data');
      process.stdin.pause();
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m2-manual') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m2-manual separately.');
    await withCore('poc3_manual', async ({ settings, children }) => {
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(),
        CRM_UI_ORIGIN: 'http://127.0.0.1:3000',
      });
      await test('poc3-m2-manual', config);
      await test('poc3-m2-ui-recovery', config);
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m3-workspace') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m3-workspace separately.');
    await withCore('poc3_workspace', async ({ settings, children }) => {
      const { config } = await startAgent(children, settings, {
        OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(),
        CRM_UI_ORIGIN: 'http://127.0.0.1:3000',
      });
      await test('poc3-m3-workspace', config);
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m3-session') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m3-session separately.');
    await withCore('poc3_session', async ({ settings, children }) => {
      const { config } = await startAgent(children, settings, {
        CRM_SESSION_TTL_SECONDS: '1', OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort(),
        CRM_UI_ORIGIN: 'http://127.0.0.1:3000',
      });
      await test('poc3-m3-session', config);
    }, { onCleanup: ({ databaseRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && servicesStopped);
    } });
    return;
  }
  if (process.argv[2] === '--poc3-m1') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m1 separately.');
    await withCore('phase5', async ({ settings }) => {
      await test('customer-read-smoke', settings);
      await test('customer-confirmation-smoke', settings);
      await test('poc3-m1-accounts', settings);
    }, { billingApi: true, onCleanup: ({ databaseRemoved, loginRemoved, servicesStopped }) => {
      assert.ok(databaseRemoved && loginRemoved && servicesStopped);
    } });
    console.log('P3-M1 account and legacy Core CRM verification passed.');
    return;
  }
  if (process.argv[2] === '--poc3-m1-foundation') {
    assert.equal(process.argv.length, 3, 'Run --poc3-m1-foundation separately.');
    await withCore('phase5', async ({ db, settings, psql }) => {
      assert.equal(sql(db, 'SELECT count(*) FROM billing_accounts WHERE is_default'), '50');
      assert.equal(sql(db, "SELECT count(*) FROM billing_accounts WHERE account_type = 'POSTPAID' AND version = 1"), '50');
      assert.equal(sql(db, `SELECT count(*) FROM public.billing_accounts AS a
        JOIN public.customer_addresses AS d ON d.id = a.billing_address_id AND d.customer_id = a.customer_id`), '50');
      await test('customer-read-smoke', settings);
      await test('customer-confirmation-smoke', settings);
      const customer = sql(db, "SELECT id FROM customers WHERE customer_ref = 'CRM-000001'");
      const account = randomUUID();
      psql(['-c', `INSERT INTO billing_accounts
        (id, account_ref, customer_id, billing_address_id, account_type, is_default)
        SELECT '${account}', 'BA-P3-M1-SECOND', customer_id, billing_address_id, 'PREPAID', false
        FROM billing_accounts WHERE account_ref = 'BA-000001'`]);
      assert.equal(sql(db, `SELECT count(*) || '|' || count(*) FILTER (WHERE is_default)
        FROM billing_accounts WHERE customer_id = '${customer}'`), '2|1');
      assert.throws(() => psql(['-c', `INSERT INTO billing_accounts
        (id, account_ref, customer_id, billing_address_id, is_default)
        SELECT '${randomUUID()}', 'BA-P3-M1-DUPLICATE', customer_id, billing_address_id, true
        FROM billing_accounts WHERE account_ref = 'BA-000001'`]), /billing_accounts_one_default_per_customer_idx/);
      const response = await fetch(settings.CRM_API_URL + '/api/customers/' + customer, {
        headers: { Authorization: 'Bearer ' + toolToken, 'X-CSR-Session': 'poc3-m1-foundation' },
        signal: AbortSignal.timeout(6000),
      });
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.equal(result.defaultBillingAccount.accountRef, 'BA-000001');
      console.log('P3-M1 V003 backfill, default uniqueness, legacy registration and explicit default projection passed.');
    }, { billing: true });
    return;
  }
  if (process.argv.includes('--poc2-m2')) {
    assert.equal(process.argv.length, 3, 'Run --poc2-m2 separately.');
    assert.equal(process.env.PGHOSTADDR ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for P2-M2.');
    const { billingSnapshot, verifyPoc2M2 } = await import('./poc2-m2-database.mjs');
    await withCore('phase5', async ({ db, settings, psql }) => {
      const query = (statement) => sql(db, statement);
      const seeded = verifyPoc2M2(query, psql);
      assert.equal(query(counts), '50|50|50|0|0|0');
      await test('customer-read-smoke', settings);
      await test('customer-confirmation-smoke', settings);
      assert.deepEqual(billingSnapshot(query), seeded);
    }, { billing: true });
    console.log('P2-M2 database checks and PoC 1 Core CRM compatibility passed.');
    return;
  }
  if (process.argv.includes('--poc2-m3')) {
    assert.equal(process.argv.length, 3, 'Run --poc2-m3 separately.');
    assert.equal(process.env.PGHOSTADDR ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for P2-M3.');
    const { verifyBillingApi } = await import('./poc2-m3-billing-api.mjs');
    await withCore('phase5', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql']);
      await verifyBillingApi(settings, (statement) => sql(db, statement));
      await test('customer-read-smoke', settings);
      await test('customer-confirmation-smoke', settings);
      const port = await localhostPort();
      await start(children, java, ['-jar', 'crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar', '--server.port=' + port],
        { ...settings, CRM_BILLING_DB_PASSWORD: 'invalid-fixture-password',
          CRM_BILLING_DB_URL: 'jdbc:postgresql://127.0.0.1:' + await localhostPort() + '/' + db }, '.', 'Started CoreCrmApplication');
      const offlineBilling = await fetch('http://127.0.0.1:' + port + '/api/billing/customers?name=Demo', { headers: {
        Authorization: 'Bearer ' + billingToken, 'X-CSR-Session': 'poc2-outage',
      }, signal: AbortSignal.timeout(6000) });
      assert.equal(offlineBilling.status, 503);
      assert.equal((await offlineBilling.json()).code, 'DATABASE_UNAVAILABLE');
    }, { billingApi: true });
    console.log('P2-M3 standalone billing API, billing outage and PoC 1 compatibility passed.');
    return;
  }
  if (process.argv.includes('--poc2-m4-intake') || process.argv.includes('--poc2-m4-live')) {
    assert.equal(process.argv.length, 3, 'Run one P2-M4 verification mode at a time.');
    assert.equal(process.env.PGHOSTADDR ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for billing intake.');
    const live = process.argv.includes('--poc2-m4-live');
    const { verifyBillingIntake, withBillingSearchModel } = await import('./poc2-m4-intake.mjs');
    const { billingSnapshot } = await import('./poc2-m2-database.mjs');
    const origin = 'http://127.0.0.1:3000';
    const crmConfig = { CRM_UI_ORIGIN: origin, CRM_SESSION_TTL_SECONDS: '3600', CRM_BILLING_READ_TOKEN: billingToken,
      CRM_BILLING_DB_URL: '', CRM_BILLING_DB_USER: '', CRM_BILLING_DB_PASSWORD: '' };
    const report = live ? await prepareBillingLiveReport() : null;
    await withCore('poc2_intake', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql']);
      const query = (statement) => sql(db, statement);
      const before = billingSnapshot(query);
      const checkReadOnly = () => {
        assert.equal(query(counts), '50|50|50|0|0|0');
        assert.deepEqual(billingSnapshot(query), before);
      };
      if (live) {
        const { verifyLiveBilling } = await import('./poc2-m4-live.mjs');
        const { agent, config } = await startAgent(children, settings, crmConfig);
        try {
          await verifyLiveBilling(agent, config.AGENT_TEST_BASE_URL, origin, (result) => report.cases.push(result));
          checkReadOnly();
          report.passed = true;
        } finally {
          const suffix = new Date().toISOString().replaceAll(/[-:.]/g, '');
          const file = join(root, 'integration-tests', 'evidence', `poc2-m4-live-${suffix}-${randomBytes(4).toString('hex')}.json`);
          await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
          console.log(file);
        }
        return;
      }
      await withBillingSearchModel(async (modelUrl, modelCalls) => {
        const { config } = await startAgent(children, settings, {
          ...crmConfig, OLLAMA_BASE_URL: modelUrl,
        });
        await verifyBillingIntake(config.AGENT_TEST_BASE_URL, modelCalls, checkReadOnly);
      });
      assert.equal(query(counts), '50|50|50|0|0|2');
      assert.deepEqual(billingSnapshot(query), before);
    }, { billingApi: true });
    console.log(`P2-M4 ${live ? 'live investigation' : 'scripted investigation'} and billing read-only checks passed.`);
    return;
  }
  if (process.argv.includes('--poc2-m5')) {
    assert.equal(process.argv.length, 3, 'Run --poc2-m5 separately.');
    assert.equal(process.env.PGHOSTADDR ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for the workspace test.');
    const { withBillingSearchModel } = await import('./poc2-m4-intake.mjs');
    const { billingSnapshot } = await import('./poc2-m2-database.mjs');
    const { verifyBillingWorkspace, workspaceRegistration } = await import('./poc2-m5-workspace.mjs');
    await withCore('poc2_workspace', async ({ db, settings, psql, children }) => {
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql']);
      const query = (statement) => sql(db, statement);
      const before = billingSnapshot(query);
      const origin = 'http://127.0.0.1:' + await localhostPort();
      await withBillingSearchModel(async (modelUrl) => {
        const { config } = await startAgent(children, settings, {
          OLLAMA_BASE_URL: modelUrl, CRM_UI_ORIGIN: origin, CRM_SESSION_TTL_SECONDS: '3600',
          CRM_BILLING_DB_URL: '', CRM_BILLING_DB_USER: '', CRM_BILLING_DB_PASSWORD: '',
        });
        await startWorkspaceProxy(children, origin, config);
        await verifyBillingWorkspace(origin, () => {
          assert.equal(query(counts), '50|50|50|0|0|0');
          assert.deepEqual(billingSnapshot(query), before);
        });
      }, workspaceRegistration);
      assert.equal(query(`SELECT count(*) FROM creation_transactions t
        JOIN customers c ON c.id = t.customer_id JOIN billing_accounts a ON a.id = t.billing_account_id AND a.customer_id = c.id
        JOIN registration_drafts d ON d.id = t.draft_id AND d.state = 'COMMITTED'
        WHERE c.identity_ref = 'DEMO-M5BROWSER01'`), '1');
      assert.deepEqual(billingSnapshot(query), before);
    }, { billingApi: true });
    console.log('P2-M5 browser and billing read-only checks passed.');
    return;
  }
  if (process.argv[2] === '--poc2-m6-safeguards') {
    assert.equal(process.argv.length, 3, 'Run --poc2-m6-safeguards separately.');
    assert.equal(process.env.PGHOSTADDR ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for P2-M6.');
    await runSafeguardEvaluation();
    return;
  }
  const evaluationModes = ['preflight', 'deterministic', 'live', 'adaptation'];
  const mode = evaluationModes.find((candidate) => process.argv[2] === `--poc2-m6-${candidate}`);
  if (mode) {
    const deterministic = mode === 'deterministic';
    const livePanel = mode === 'live';
    const adaptation = mode === 'adaptation';
    assert.equal(process.env.PGHOSTADDR ?? '127.0.0.1', '127.0.0.1', 'Use loopback PostgreSQL for the P2-M6 evaluation.');
    const evaluation = await import('./poc2-m6-preflight.mjs');
    const seed = evaluation.readEvaluationSeed(process.argv.slice(3));
    const report = { phase: `P2-M6 ${mode}`, strategy: deterministic ? 'fixed-rules' : 'live-model',
      startedAt: new Date().toISOString(), passed: false };
    let stage = 'capture_configuration';
    try {
      Object.assign(report, await evaluation.evaluationMetadata(root, run, seed));
      if (!deterministic) {
        stage = 'model_setup';
        const live = await prepareBillingLiveReport();
        Object.assign(report, { model: live.model, modelDigest: live.digest, ollamaVersion: live.ollamaVersion });
      }
      if (mode !== 'preflight') report.workspaceSetup = 'exact-fixture-search-and-explicit-workspace-selection';
      if (adaptation) {
        stage = 'core_panel_verification';
        report.corePanel = await evaluation.readCoreAdaptationReport(root, report);
        for (const contrast of report.corePanel.contrasts) {
          console.log(`${contrast.name}: ${contrast.passedPairs}/${contrast.total} pairs passed (requires ${contrast.required}).`);
        }
      }
      stage = 'disposable_stack';
      await withCore('poc2_eval', async ({ db, settings, psql, children }) => {
        report.bindings = { core: true, billing: true, postgresVersion: sql(db, 'SHOW server_version') };
        stage = 'fixture_validation';
        psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql']);
        const query = (statement) => sql(db, statement);
        const fixtures = evaluation.verifyEvaluationFixtures(query);
        report.fixturesVerified = Object.keys(fixtures).length;
        console.log(`Verified ${report.fixturesVerified} fixture scenarios. Scheduled ${report.schedule.panel.length} panel and ${report.schedule.priority.length} priority trials.`);
        const origin = 'http://127.0.0.1:3000';
        stage = mode === 'preflight' ? 'preflight_trial' : `${mode}_panel`;
        await evaluation.withEvaluationCrm(settings.CORE_CRM_BASE_URL, async (crmBase, captured) => {
          const factory = { deterministic: 'create_deterministic_app', live: 'create_live_panel_app', adaptation: 'create_priority_panel_app' }[mode];
          const entry = factory ? ['experiments.poc2_deterministic_api:' + factory, '--factory'] : [];
          const { agent, config } = await startAgent(children, settings, {
            CORE_CRM_BASE_URL: crmBase, CRM_UI_ORIGIN: origin, CRM_SESSION_TTL_SECONDS: '3600',
            CRM_BILLING_DB_URL: '', CRM_BILLING_DB_USER: '', CRM_BILLING_DB_PASSWORD: '',
            ...(deterministic ? { OLLAMA_BASE_URL: 'http://127.0.0.1:' + await localhostPort() } : {}),
          }, entry);
          const study = { agent, base: config.AGENT_TEST_BASE_URL, origin, captured, fixtures, sql: query, report };
          if (deterministic) await evaluation.runDeterministicPanel(study);
          else if (livePanel) await evaluation.runLivePanel(study);
          else if (adaptation) await evaluation.runPriorityPanel(study);
          else await evaluation.runEvaluationPreflight(study);
        });
        report.relayStopped = true;
        stage = 'cleanup';
      }, { billingApi: true, onCleanup: (result) => { report.cleanup = result; } });
      if (livePanel || adaptation) {
        stage = 'model_verification';
        const tags = await readOllamaMetadata('/api/tags');
        report.modelDigestUnchanged = tags.models.find(({ name }) => name === report.model)?.digest === report.modelDigest;
        assert.ok(report.modelDigestUnchanged, 'The model tag changed during evaluation.');
      }
      report.passed = report.panelGate?.passed ?? report.adaptationGate?.passed ?? true;
      if (!report.passed) process.exitCode = 1;
      let result;
      if (adaptation) {
        const contrast = report.priorityContrast;
        result = `${contrast.passedPairs}/${contrast.total} first-lookup priority pairs passed (requires ${contrast.required})`;
      } else {
        result = report.summary ? `${report.summary.passed}/${report.summary.trials} trials passed` : `${report.preflight.fixture} ${report.preflight.status}`;
      }
      console.log(`P2-M6 ${mode}: ${result}. Database snapshot and cleanup checks passed.`);
    } catch (error) {
      report.failure = { stage, type: error.name };
      throw error;
    } finally {
      report.finishedAt = new Date().toISOString();
      const suffix = report.finishedAt.replaceAll(/[-:.]/g, '');
      const file = join(root, 'integration-tests', 'evidence', `poc2-m6-${mode}-${suffix}-${randomBytes(4).toString('hex')}.json`);
      await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      console.log(file);
    }
    return;
  }
  const models = await fetch(ollama + '/api/tags', { signal: AbortSignal.timeout(5000) });
  assert.ok((await models.json()).models.some(({ name }) => name === model), 'Install ' + model + ' in local Ollama.');
  const version = await fetch(ollama + '/api/version', { signal: AbortSignal.timeout(5000) });
  const ollamaVersion = (await version.json()).version;
  console.log('Node ' + process.version + ', Ollama ' + ollamaVersion + ', ' + model);

  if (process.argv.includes('--search-trace')) {
    assert.ok(!process.argv.includes('--search-load'), 'Run --search-trace and --search-load separately.');
    await withCore('search_trace', async ({ db, settings, children }) => {
      const origin = 'http://127.0.0.1:' + await localhostPort();
      await withCustomerSearchTrace({ ollamaUrl: ollama, crmUrl: settings.CORE_CRM_BASE_URL, model }, async (capture) => {
        const { agent, config } = await startAgent(children, settings, {
          OLLAMA_BASE_URL: capture.ollamaBase, CORE_CRM_BASE_URL: capture.crmBase, CRM_UI_ORIGIN: origin,
        });
        await startWorkspaceProxy(children, origin, config);
        await traceSearch(db, origin, agent, capture.record);
        assert.equal(sql(db, counts), '50|50|50|0|0|1', 'The trace should only add one search audit event.');
      });
    });
    return;
  }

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
    await startWorkspaceProxy(children, origin, config);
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

async function runSafeguardEvaluation() {
  const { evaluationMetadata, verifyEvaluationFixtures } = await import('./poc2-m6-preflight.mjs');
  const { verifySafeguards } = await import('./poc2-m6-safeguards.mjs');
  const report = { phase: 'P2-M6 safeguards', strategy: 'scripted-model-and-injected-dependency-failures',
    startedAt: new Date().toISOString(), nodeVersion: process.version, checks: [], unitChecks: [], passed: false };
  let stage = 'capture_configuration';
  try {
    const { schedule, seed, ...metadata } = await evaluationMetadata(root, run, 42);
    Object.assign(report, metadata);
    for (const path of ['integration-tests/poc2-m6-safeguards.mjs', 'integration-tests/poc2-m3-billing-api.mjs',
      'integration-tests/poc2-m4-intake.mjs', 'ai-agent/tests/test_billing_evidence.py', 'ai-agent/tests/test_billing_intake.py']) {
      report.sourceHashes[path] = createHash('sha256').update(await readFile(join(root, path))).digest('hex');
    }
    stage = 'billing_unit_checks';
    report.unitChecks = JSON.parse(run(join(root, 'ai-agent/.venv/bin/python'), ['-c', `
import json
import sys
import unittest

sys.path.insert(0, 'ai-agent')

class Results(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.cases = {}

    def startTest(self, test):
        super().startTest(test)
        self.cases[test.id()] = False

    def addSuccess(self, test):
        self.cases[test.id()] = True

result = Results()
unittest.defaultTestLoader.discover('ai-agent/tests', 'test_billing*.py').run(result)
print(json.dumps([{'id': name, 'passed': passed} for name, passed in result.cases.items()]))
`]));
    stage = 'disposable_stack';
    await withCore('poc2_guards', async ({ db, settings, psql, children }) => {
      const query = (statement) => sql(db, statement);
      report.bindings = { core: true, billing: true, postgresVersion: query('SHOW server_version') };
      psql(['-1', '-f', 'database/seed/seed_poc2_billing.sql']);
      report.fixturesVerified = Object.keys(verifyEvaluationFixtures(query)).length;
      stage = 'safeguards';
      await verifySafeguards({ report, sql: query, psql, settings,
        startAgent: (options) => startAgent(children, settings, options) });
      stage = 'cleanup';
    }, { billingApi: true, onCleanup: (result) => { report.cleanup = result; } });
    report.summary = {
      passedChecks: report.checks.filter(({ passed }) => passed).length, checks: report.checks.length,
      passedUnitChecks: report.unitChecks.filter(({ passed }) => passed).length, unitChecks: report.unitChecks.length,
      directApiRequests: report.checks[0]?.requests?.length ?? 0,
    };
    const { passedChecks, checks, passedUnitChecks, unitChecks } = report.summary;
    report.passed = report.databaseUnchanged && checks > 0 && passedChecks === checks &&
      unitChecks > 0 && passedUnitChecks === unitChecks;
    if (!report.passed) process.exitCode = 1;
    console.log(`P2-M6 safeguards: ${passedChecks}/${checks} integration checks and ${passedUnitChecks}/${unitChecks} unit checks passed.`);
  } catch (error) {
    report.failure = { stage, type: error.name };
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    const suffix = report.finishedAt.replaceAll(/[-:.]/g, '');
    const file = join(root, 'integration-tests', 'evidence', `poc2-m6-safeguards-${suffix}-${randomBytes(4).toString('hex')}.json`);
    await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(file);
  }
}

async function prepareBillingLiveReport() {
  const [tags, version, running] = await Promise.all([
    readOllamaMetadata('/api/tags'), readOllamaMetadata('/api/version'), readOllamaMetadata('/api/ps'),
  ]);
  const modelRecord = tags.models.find(({ name }) => name === model);
  assert.ok(modelRecord, `Install ${model} in local Ollama.`);
  if (!running.models.some(({ digest, context_length: length }) => digest === modelRecord.digest && length === 8192)) {
    const warmed = await fetch(ollama + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply only OK.' }], stream: false, think: false,
        options: { temperature: 0, num_ctx: 8192, num_predict: 4 } }), signal: AbortSignal.timeout(50000) });
    assert.equal(warmed.status, 200, 'Ollama warm-up failed.');
    await warmed.json();
  }
  return { model, digest: modelRecord.digest, ollamaVersion: version.version,
    startedAt: new Date().toISOString(), passed: false, cases: [] };
}

async function readOllamaMetadata(path) {
  try {
    const response = await fetch(ollama + path, { signal: AbortSignal.timeout(12000) });
    assert.ok(response.ok);
    return await response.json();
  } catch (error) {
    throw new Error(`Could not read local Ollama metadata at ${path} (${error.name}).`, { cause: error });
  }
}

main().catch((error) => {
  console.error(error.message.replaceAll(toolToken, '[redacted]').replaceAll(trustedToken, '[redacted]')
    .replaceAll(billingToken, '[redacted]').replaceAll(billingPassword, '[redacted]'));
  process.exitCode = 1;
});
