import { randomInt, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const users = 10;
const durationMs = 30_000;
const timeoutMs = 65_000;
const evidenceDir = fileURLToPath(new URL('./evidence/', import.meta.url));

function searchCases(fixtures) {
  const fields = [
    ['name', 'full_name', 'named'],
    ['mobile', 'mobile', 'with mobile number'],
    ['reference', 'customer_ref', 'with customer reference'],
  ];
  const groups = fields.map(([kind, field, wording]) => Array.from(
    Map.groupBy(fixtures, (row) => row[field]), ([value, matches], index) => ({
      id: kind + '-' + (index + 1),
      kind,
      message: 'Search for existing customers ' + wording + ' ' + value + '.',
      expected: matches.map((row) => row.customer_ref).sort(),
    }),
  ));
  groups[0].push({ id: 'name-no-match', kind: 'name', message: 'Search for existing customers named Zzzz No Fixture.', expected: [] });
  return groups;
}

function latency(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((left, right) => left - right);
  const percentile = (fraction) => Math.round(ordered[Math.ceil(ordered.length * fraction) - 1]);
  return { samples: ordered.length, p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) };
}

export async function runCustomerSearchLoad({ api, origin, fixtures, agentStderr, databaseEvidence, model, ollamaVersion }) {
  mkdirSync(evidenceDir, { recursive: true });
  const path = join(evidenceDir, 'customer-search-10x30-' + new Date().toISOString().replaceAll(':', '-') + '.jsonl');
  const file = openSync(path, 'wx', 0o600);
  console.log('Load evidence: ' + path);
  const log = (event) => writeSync(file, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
  const operations = new Map();
  const lines = createInterface({ input: agentStderr });
  lines.on('line', (line) => {
    const marker = line.indexOf('{"operation":');
    if (marker < 0) return;
    try {
      const entry = JSON.parse(line.slice(marker));
      const { correlationId, operation, durationMs, outcome } = entry;
      if (!correlationId || !Number.isFinite(durationMs)) return;
      if (operation !== 'ollama.chat' && operation !== 'search_customer') return;
      const timings = operations.get(correlationId) ?? {};
      timings[operation] = { durationMs, outcome };
      operations.set(correlationId, timings);
    } catch {
      // Uvicorn also writes non-JSON diagnostics to this stream.
    }
  });

  try {
    const groups = searchCases(fixtures);
    log({ event: 'configuration', users, durationMs, timeoutMs, model, ollamaVersion, fixtureCount: fixtures.length,
      workload: 'Closed loop, one in-flight search per user, random criterion and fixture, 100–300 ms think time',
      timing: 'Agent Ollama duration includes local request, model queue, inference, and reply parsing' });
    const sessions = await Promise.all(Array.from({ length: users }, async () => {
      const response = await fetch(api + '/session', { method: 'POST', headers: { Origin: origin },
        signal: AbortSignal.timeout(5000) });
      if (response.status !== 200) throw new Error('Session setup returned HTTP ' + response.status);
      const cookie = response.headers.get('set-cookie')?.split(';')[0];
      if (!cookie) throw new Error('The agent did not set a session cookie.');
      return cookie;
    }));
    if (new Set(sessions).size !== users) throw new Error('The test did not obtain ten independent sessions.');
    log({ event: 'sessions_ready', users });
    const started = performance.now();
    const deadline = started + durationMs;
    const results = [];
    console.log('Starting 10 concurrent CSR sessions for 30 seconds.');

    await Promise.all(sessions.map(async (cookie, index) => {
      for (let request = 1; performance.now() < deadline; request += 1) {
        const group = groups[randomInt(groups.length)];
        const scenario = group[randomInt(group.length)];
        const correlationId = randomUUID();
        const user = index + 1;
        const sent = performance.now();
        log({ event: 'search_started', user, request, correlationId, caseId: scenario.id, criterion: scenario.kind,
          startedAfterMs: Math.round(sent - started), expectedMatches: scenario.expected.length });
        let status;
        let outcome;
        let matches;
        try {
          const response = await fetch(api + '/chat', { method: 'POST', headers: {
            Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Correlation-Id': correlationId,
          }, body: JSON.stringify({ message: scenario.message }), signal: AbortSignal.timeout(timeoutMs) });
          status = response.status;
          const body = await response.json();
          const result = body?.result;
          if (response.headers.get('x-correlation-id') !== correlationId) outcome = 'correlation_mismatch';
          else if (!response.ok) outcome = body?.code ?? 'http_failure';
          else if (!result) outcome = 'no_tool';
          else if (result.type !== 'CUSTOMER_SEARCH' || !Array.isArray(result.data?.items)) outcome = 'unexpected_result';
          else {
            const refs = result.data.items.map((item) => item.customerRef).sort();
            matches = refs.length;
            outcome = JSON.stringify(refs) === JSON.stringify(scenario.expected) && result.data.hasMore === false
              ? 'matched' : 'result_mismatch';
          }
        } catch (error) {
          outcome = error.name === 'TimeoutError' ? 'client_timeout' : 'request_or_response_failure';
        }
        const elapsedMs = Math.round(performance.now() - sent);
        const result = { user, request, correlationId, caseId: scenario.id, criterion: scenario.kind,
          status, outcome, matches, expectedMatches: scenario.expected.length, elapsedMs };
        results.push(result);
        log({ event: 'search_completed', ...result });
        await wait(Math.min(randomInt(100, 301), Math.max(0, deadline - performance.now())));
      }
    }));

    const wallMs = Math.round(performance.now() - started);
    const database = databaseEvidence();
    const audit = new Map(database.searches.map(({ correlation_id, outcome }) => [correlation_id, outcome]));
    const matched = results.filter((entry) => entry.outcome === 'matched');
    const auditMismatches = matched.filter(({ correlationId, expectedMatches }) =>
      audit.get(correlationId) !== (expectedMatches ? 'FOUND' : 'NO_MATCH')).length;
    for (const { correlationId } of results) {
      log({ event: 'trace', correlationId, timings: operations.get(correlationId) ?? {}, audit: audit.get(correlationId) ?? null });
    }
    const unchanged = database.customers === fixtures.length && database.addresses === fixtures.length &&
      database.accounts === fixtures.length && database.drafts === 0 && database.transactions === 0;
    const summary = {
      event: 'summary', sent: results.length, correct: matched.length, failed: results.length - matched.length,
      outcomes: Object.fromEntries(Array.from(Map.groupBy(results, (entry) => entry.outcome), ([key, entries]) => [key, entries.length])),
      criteria: Object.fromEntries(Array.from(Map.groupBy(results, (entry) => entry.criterion), ([key, entries]) => [key, entries.length])),
      activeWindowMs: durationMs, wallMs, drainMs: Math.max(0, wallMs - durationMs),
      endToEndMs: latency(results.map((entry) => entry.elapsedMs)),
      ollamaMs: latency(Array.from(operations.values()).flatMap((entry) => entry['ollama.chat']?.durationMs ?? [])),
      crmSearchMs: latency(Array.from(operations.values()).flatMap((entry) => entry.search_customer?.durationMs ?? [])),
      auditRows: database.searches.length, auditMismatches, unchanged,
      passed: matched.length === results.length && results.length >= users && auditMismatches === 0 &&
        database.searches.length === results.length && operations.size === results.length && unchanged,
    };
    log({ ...summary, databaseCounts: { customers: database.customers, addresses: database.addresses,
      accounts: database.accounts, drafts: database.drafts, transactions: database.transactions } });
    console.log(JSON.stringify(summary));
    if (!summary.passed) throw new Error('Customer search load acceptance failed. See the saved evidence.');
  } catch (error) {
    log({ event: 'run_error', message: error.message });
    throw error;
  } finally {
    lines.close();
    closeSync(file);
  }
}
