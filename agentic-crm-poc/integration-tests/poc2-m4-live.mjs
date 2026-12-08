import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const cases = [
  { fixture: 'P2-T04', customer: 'CRM-000034', status: 'EXPLAINED', explained: '120.00', residual: '0.00',
    reads: ['discount', 'usage'], causes: ['DISCOUNT_EXPIRED', 'ROAMING_USAGE_CHANGE'] },
  { fixture: 'P2-T03', customer: 'CRM-000033', status: 'EXPLAINED', explained: '120.00', residual: '0.00',
    reads: ['subscriptions', 'order'], causes: ['RECURRING_ORDER_CHANGE'], ordered: true },
  { fixture: 'P2-T06', customer: 'CRM-000036', status: 'PARTIAL', explained: '0.00', residual: '120.00',
    reads: ['subscriptions'], causes: [], unresolved: 1 },
  { fixture: 'P2-T12', customer: 'CRM-000043', status: 'PARTIAL', explained: '120.00', residual: '0.00',
    reads: ['usage'], causes: ['ROAMING_USAGE_CHANGE'], unresolved: 2 },
];

export async function verifyLiveBilling(agent, base, origin, record) {
  async function post(path, body, cookie) {
    const correlation = randomUUID();
    const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Correlation-Id': correlation };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000) });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(response.headers.get('x-correlation-id'), correlation);
    return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  for (const expected of cases) {
    const { cookie } = await post('/session', {});
    const started = await post('/billing-investigations', { message: `Why did the bill increase for ${expected.customer}?` }, cookie);
    if (started.payload.status !== 'NEEDS_CUSTOMER' || started.payload.choices?.items.length !== 1) {
      record({ fixture: expected.fixture, runId: started.payload.runId, status: started.payload.status,
        reason: started.payload.reason, stage: 'CUSTOMER_RESOLUTION' });
    }
    assert.equal(started.payload.status, 'NEEDS_CUSTOMER', JSON.stringify(started.payload));
    assert.equal(started.payload.choices?.items.length, 1, JSON.stringify(started.payload));
    const [match] = started.payload.choices.items;
    assert.equal(match.customerRef, expected.customer);
    const { payload } = await post(`/billing-investigations/${started.payload.runId}/selection`,
      { kind: 'CUSTOMER', version: started.payload.version, id: match.id }, cookie);

    let trace = [];
    for (let retries = 0; retries < 10; retries += 1) {
      trace = agent.log.split('\n').flatMap((line) => {
        const start = line.indexOf('{"operation":');
        if (start === -1) return [];
        try {
          const data = JSON.parse(line.slice(start));
          return data.runId === payload.runId ? [data] : [];
        } catch {
          return [];
        }
      });
      if (trace.some((line) => line.operation === 'billing_investigation' && line.correlationId === payload.correlationId)) break;
      await wait(50);
    }
    const steps = trace.filter((row) => row.stepId);
    const reads = steps.filter((row) => /^billing_crm\.(usage|discount|subscriptions|order)$/.test(row.operation));
    const names = reads.map((row) => row.operation.split('.')[1]);
    const detail = { fixture: expected.fixture, runId: payload.runId, status: payload.status, reason: payload.reason,
      explainedDelta: payload.comparison?.explainedDelta ?? null, unexplainedDelta: payload.comparison?.unexplainedDelta ?? null,
      outcome: names, steps };
    record(detail);
    assert.equal(payload.status, expected.status, JSON.stringify(detail));
    assert.equal(payload.reason, expected.status === 'EXPLAINED' ? 'RECONCILED' : 'EVIDENCE_MISSING');
    assert.equal(payload.comparison.explainedDelta, expected.explained);
    assert.equal(payload.comparison.unexplainedDelta, expected.residual);
    assert.equal(payload.findings.filter((finding) => finding.state === 'UNVERIFIED').length, expected.unresolved ?? 0);
    const verified = payload.findings.filter((finding) => finding.state === 'CONFIRMED');
    assert.deepEqual(verified.map((finding) => finding.causeCode).sort(), expected.causes.toSorted());
    assert.deepEqual(verified.flatMap((finding) => finding.evidenceRefs).sort(), payload.evidence.map((source) => source.ref).sort());
    assert.deepEqual(expected.ordered ? names : names.toSorted(), expected.ordered ? expected.reads : expected.reads.toSorted());
    assert.deepEqual(steps.map((step) => step.step), Array.from({ length: steps.length }, (_, index) => index + 1));
    assert.deepEqual(steps.filter((step) => step.operation.startsWith('billing_crm.')).slice(0, 3).map((step) => step.operation),
      ['billing_crm.search', 'billing_crm.accounts', 'billing_crm.comparison']);
    assert.equal(new Set(steps.map((step) => step.stepId)).size, steps.length);
    assert.ok(reads.every((step) => step.correlationId === payload.correlationId));
    console.log(`${expected.fixture} ${payload.status} explained ${expected.explained}, residual ${expected.residual}. ${names.join(' → ')}.`);
  }
}
