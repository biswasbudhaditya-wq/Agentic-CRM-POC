import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { billingSnapshot } from './poc2-m2-database.mjs';

const { cases } = JSON.parse(readFileSync(new URL('../database/seed/poc2_billing_expected.json', import.meta.url)));
const customerSearch = '/api/billing/customers';
const keys = (object) => Object.keys(object).sort();
const allKeys = (object, expected) => assert.deepEqual(keys(object), [...expected].sort());

function fixtureId(family, scenario, slot) {
  return `b2000000-0000-4000-${family}-${String(scenario).padStart(6, '0')}${String(slot).padStart(6, '0')}`;
}

function monthEnd(start) {
  const date = new Date(start + 'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

export async function verifyBillingApi(env, sql, record) {
  const token = env.CRM_BILLING_READ_TOKEN;
  const baseline = billingSnapshot(sql);
  const crmSnapshot = () => sql(`SELECT ${['customers', 'customer_addresses', 'billing_accounts', 'registration_drafts',
    'creation_transactions', 'audit_events'].map((table) => `(SELECT md5(coalesce(jsonb_agg(t ORDER BY id)::text, '')) FROM ${table} t)`).join(', ')}`);
  const crmBefore = crmSnapshot();
  let calls = 0;
  let fixture = null;

  async function request(path, status = 200, code = null, options = {}) {
    calls += 1;
    const trace = randomUUID();
    const step = randomUUID();
    const headers = { 'X-Correlation-Id': trace, 'X-Investigation-Step-Id': step };
    if (options.token !== null) headers.Authorization = 'Bearer ' + (options.token ?? token);
    if (options.session !== null) headers['X-CSR-Session'] = 'poc2-api-smoke';
    const response = await fetch(env.CRM_API_URL + path, {
      method: options.method ?? 'GET', headers, signal: AbortSignal.timeout(6000),
    });
    const route = path.split('?')[0].replace(/\/[0-9a-f-]{36}(?=\/|$)/g, '/{id}');
    const check = { fixture, route, method: options.method ?? 'GET', expectedStatus: status, status: response.status,
      expectedCode: code, correlationId: trace, stepId: step, passed: false };
    try {
      const body = await response.json();
      assert.equal(response.status, status, path.split('?')[0]);
      if (path.startsWith(customerSearch) && status !== 405) {
        assert.equal(response.headers.get('x-correlation-id'), trace);
        assert.equal(response.headers.get('x-investigation-step-id'), step);
      }
      if (code) {
        assert.equal(body.code, code);
        assert.equal(body.correlationId, trace);
        if (path.startsWith(customerSearch)) allKeys(body, ['code', 'message', 'correlationId', ...(body.reason ? ['reason'] : [])]);
      }
      check.passed = true;
      return body;
    } finally {
      record?.(check);
    }
  }

  await request(customerSearch + '?name=Priya', 401, 'INVALID_CREDENTIALS', { token: null });
  await request(customerSearch + '?name=Priya', 401, 'INVALID_CREDENTIALS', { token: env.CRM_TOOL_TOKEN });
  await request(customerSearch + '?name=Priya', 401, 'INVALID_CREDENTIALS', { token: env.CRM_TRUSTED_ACTION_TOKEN });
  await request(customerSearch + '?name=Priya', 401, 'SESSION_REQUIRED', { session: null });
  await request('/api/customers', 401, 'INVALID_CREDENTIALS', { method: 'POST' });
  await request(customerSearch, 405, null, { method: 'POST' });
  for (const params of ['', '?name=a&name=b', '?name=x%00y', '?name=x%09y', '?name=%20', '?unknown=x', '?mobile=abc']) {
    await request(customerSearch + params, 400, 'INVALID_REQUEST');
  }
  const priya = await request(customerSearch + '?name=+pRiyA++SeN+');
  assert.deepEqual(priya.items.map(({ customerRef }) => customerRef), ['CRM-000002', 'CRM-000004']);
  for (const item of priya.items) {
    allKeys(item, ['id', 'customerRef', 'fullName', 'mobileMasked']);
    assert.match(item.mobileMasked, /^\*+\d{4}$/);
  }
  const capped = await request(customerSearch + '?name=a');
  assert.equal(capped.items.length, 10);
  assert.equal(capped.hasMore, true);
  assert.deepEqual(await request(customerSearch + '?name=%25_'), { items: [], hasMore: false });
  assert.deepEqual(await request(customerSearch + '?mobile=%2B%28202%29+555-0102&name=Priya'), { items: [priya.items[0]], hasMore: false });
  await request(`${customerSearch}/${randomUUID()}/accounts`, 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(`${customerSearch}/invalid/accounts`, 400, 'INVALID_REQUEST');

  const checked = {};
  for (const [scenario, expected] of Object.entries(cases)) {
    fixture = scenario;
    const ordinal = Number(expected.accountRef.slice(3)) - 30;
    const customer = 'CRM-' + expected.accountRef.slice(3);
    const { items: [match] } = await request(`${customerSearch}?customerRef=${customer}`);
    assert.equal(match.customerRef, customer);
    const { items } = await request(`${customerSearch}/${match.id}/accounts`);
    assert.equal(items.length, 1);
    const [account] = items;
    assert.deepEqual(account, { id: account.id, accountRef: expected.accountRef, status: 'ACTIVE' });
    const accountPath = `${customerSearch}/${match.id}/accounts/${account.id}`;
    const expectedInvoice = (start, total, slot) => ({ id: fixtureId(8001, ordinal, slot),
      invoiceRef: `P2-INV-${String(ordinal).padStart(2, '0')}-${start.slice(0, 7).replace('-', '')}`,
      periodStart: start, periodEndExclusive: monthEnd(start), totalAmount: total });
    const [latestStart, latestTotal] = Object.entries(expected.invoices).at(-1);
    assert.deepEqual(await request(accountPath + '/invoices/latest'),
      { currency: 'INR', invoice: expectedInvoice(latestStart, latestTotal, 2) }, scenario);
    if (expected.changes === null) {
      const unavailable = await request(accountPath + '/comparison', 422, 'BILLING_COMPARISON_UNAVAILABLE');
      assert.equal(unavailable.reason, expected.reason, scenario);
      continue;
    }

    const comparison = await request(accountPath + '/comparison');
    allKeys(comparison, ['currency', 'previous', 'current', 'delta', 'changes']);
    assert.equal(comparison.currency, 'INR');
    assert.equal(comparison.delta, expected.delta, scenario);
    for (const [index, key] of ['previous', 'current'].entries()) {
      const [start, total] = Object.entries(expected.invoices)[index];
      assert.deepEqual(comparison[key], expectedInvoice(start, total, index + 1));
    }
    assert.deepEqual(comparison.changes.map((change) => `${change.category}:${change.componentId}`),
      comparison.changes.map((change) => `${change.category}:${change.componentId}`).sort());
    const { current } = comparison;
    const changes = {};
    const scopePath = (id, invoice = current.id) => `${accountPath}/invoices/${invoice}/changes/${id}`;
    for (const [name, amounts] of Object.entries(expected.changes)) {
      const slot = ['base', 'roaming', 'discount', 'plan', 'other', 'offset'].indexOf(name) + 1;
      const id = fixtureId(8002, ordinal, slot);
      const change = comparison.changes.find(({ componentId }) => componentId === id);
      assert.deepEqual(change, { componentId: id, category: ['OTHER', 'ROAMING_USAGE', 'DISCOUNT', 'RECURRING', 'OTHER', 'OTHER'][slot - 1],
        label: ['Base charges', 'Roaming usage', 'Promotional discount', 'Monthly plan', 'Other charge', 'Other adjustment'][slot - 1],
        previousLineId: amounts[0] === '0.00' ? null : fixtureId(8003, ordinal, 100 + slot),
        currentLineId: amounts[1] === '0.00' ? null : fixtureId(8003, ordinal, 200 + slot),
        previousAmount: amounts[0], currentAmount: amounts[1], changeAmount: amounts[2] }, scenario);
      changes[name] = change;
    }
    assert.equal(comparison.changes.length, Object.keys(changes).length);
    checked[scenario] = { accountPath, scopePath, comparison, changes, customerId: match.id };

    if (expected.sources.usage) {
      const url = scopePath(changes.roaming.componentId) + '/usage';
      if (scenario === 'P2-T11-USAGE') {
        await request(url, 404, 'BILLING_EVIDENCE_UNAVAILABLE');
      } else {
        const [side, empty] = changes.roaming.currentLineId ? ['current', 'previous'] : ['previous', 'current'];
        const actual = await request(url);
        assert.deepEqual(actual, { [side]: expected.sources.usage.map((amount, index) => ({
          id: fixtureId(8004, ordinal, index + 1), invoiceLineId: changes.roaming[side + 'LineId'],
          occurredOn: comparison[side].periodStart.slice(0, 8) + String(index + 10), usageType: 'ROAMING', billedAmount: amount,
        })), [empty]: [] });
      }
    }
    if (expected.sources.discount) {
      const actual = await request(scopePath(changes.discount.componentId) + '/discount');
      assert.deepEqual(actual, { previous: { id: fixtureId(8005, ordinal, 1), invoiceLineId: changes.discount.previousLineId,
        creditAmount: expected.sources.discount, validFrom: comparison.previous.periodStart, validUntilExclusive: current.periodStart } });
    }
    if (expected.sources.snapshots) {
      const url = scopePath(changes.plan.componentId);
      const orderId = expected.sources.order ? fixtureId(8006, ordinal, 1) : null;
      const actual = await request(url + '/subscriptions');
      for (const [index, side] of ['previous', 'current'].entries()) {
        assert.deepEqual(actual[side], { id: fixtureId(8007, ordinal, index + 1), invoiceId: comparison[side].id,
          planRef: 'P2-PLAN-' + expected.sources.snapshots[index], monthlyAmount: expected.sources.snapshots[index],
          effectiveFrom: comparison[side].periodStart, orderChangeId: side === 'current' ? orderId : null });
      }
      allKeys(actual, ['previous', 'current']);
      if (orderId) {
        const order = await request(`${url}/orders/${orderId}`);
        assert.deepEqual(order, { id: orderId, status: expected.sources.order,
          completedOn: expected.sources.order === 'COMPLETED' ? '2026-09-29' : null,
          effectiveOn: current.periodStart, fromMonthlyAmount: expected.sources.snapshots[0],
          toMonthlyAmount: expected.sources.snapshots[1] });
      } else {
        await request(`${url}/orders/${randomUUID()}`, 404, 'BILLING_SCOPE_NOT_FOUND');
      }
    }
  }
  fixture = null;

  const usage = checked['P2-T01'];
  const plan = checked['P2-T03'];
  const roamingId = usage.changes.roaming.componentId;
  const usageUrl = usage.scopePath(roamingId) + '/usage';
  const anotherCustomer = usage.accountPath.replace(usage.customerId, plan.customerId);
  await request(anotherCustomer + '/comparison', 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(anotherCustomer + '/invoices/latest', 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(usage.accountPath + '/invoices/latest', 401, 'INVALID_CREDENTIALS', { token: env.CRM_TOOL_TOKEN });
  const { items: [noBillsCustomer] } = await request(customerSearch + '?customerRef=CRM-000008');
  const { items: [noBillsAccount] } = await request(`${customerSearch}/${noBillsCustomer.id}/accounts`);
  assert.deepEqual(await request(`${customerSearch}/${noBillsCustomer.id}/accounts/${noBillsAccount.id}/invoices/latest`),
    { currency: 'INR', invoice: null });
  await request(usage.scopePath(roamingId, plan.comparison.current.id) + '/usage', 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(usage.scopePath(plan.changes.plan.componentId) + '/subscriptions', 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(usage.scopePath(roamingId) + '/discount', 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(usage.scopePath(roamingId, usage.comparison.previous.id) + '/usage', 409, 'BILLING_COMPARISON_CHANGED');
  await request(plan.scopePath(plan.changes.plan.componentId) + '/orders/' + fixtureId(8006, 5, 1), 404, 'BILLING_SCOPE_NOT_FOUND');
  await request(usageUrl + '?name=unused', 400, 'INVALID_REQUEST');

  // Each mutation is made by the test operator in the already verified disposable database.
  async function changed(setup, restore, check) {
    sql(setup);
    try {
      await check();
    } finally {
      sql(restore);
    }
  }
  const invoice = usage.comparison.current.id;
  const line = usage.changes.roaming.currentLineId;
  await changed(`UPDATE billing_invoices SET total_amount = 721.00 WHERE id = '${invoice}'`,
    `UPDATE billing_invoices SET total_amount = 720.00 WHERE id = '${invoice}'`, async () => {
      const result = await request(usage.accountPath + '/comparison', 422, 'BILLING_COMPARISON_UNAVAILABLE');
      assert.equal(result.reason, 'INCONSISTENT_TOTALS');
      const latest = await request(usage.accountPath + '/invoices/latest', 422, 'BILLING_INVOICE_UNAVAILABLE');
      assert.equal(latest.reason, 'INCONSISTENT_TOTALS');
    });
  await changed(`INSERT INTO billing_usage_events
      SELECT md5('p2-m3-event-' || i)::uuid, billing_account_id, id, DATE '2026-10-10', 'ROAMING', 0.00
      FROM billing_invoice_lines CROSS JOIN generate_series(1,19) AS i WHERE id = '${line}'`,
    `DELETE FROM billing_usage_events WHERE invoice_line_id = '${line}' AND billed_amount = 0`, async () => {
      await request(usageUrl, 422, 'BILLING_EVIDENCE_LIMIT');
    });
  await changed(`INSERT INTO billing_charge_components
      SELECT md5('p2-m3-extra-component-' || n)::uuid, billing_account_id, 'OTHER', 'Limit fixture'
      FROM billing_invoices CROSS JOIN generate_series(1,25) AS n WHERE id = '${invoice}';
    INSERT INTO billing_invoice_lines
      SELECT md5('p2-m3-extra-line-' || id)::uuid, billing_account_id, '${invoice}', id, 1.00
      FROM billing_charge_components WHERE label = 'Limit fixture';
    UPDATE billing_invoices SET total_amount = 745.00 WHERE id = '${invoice}'`,
    `DELETE FROM billing_invoice_lines WHERE component_id IN (SELECT id FROM billing_charge_components WHERE label = 'Limit fixture');
     DELETE FROM billing_charge_components WHERE label = 'Limit fixture';
     UPDATE billing_invoices SET total_amount = 720.00 WHERE id = '${invoice}'`, async () => {
      const result = await request(usage.accountPath + '/comparison', 422, 'BILLING_COMPARISON_UNAVAILABLE');
      assert.equal(result.reason, 'EVIDENCE_LIMIT');
    });
  await changed(`ALTER TABLE billing_invoices ENABLE ROW LEVEL SECURITY;
      CREATE POLICY poc2_read_transaction ON billing_invoices FOR SELECT TO agentic_crm_billing_reader
      USING (current_setting('transaction_read_only') = 'on' AND current_setting('transaction_isolation') = 'repeatable read')`,
    'DROP POLICY poc2_read_transaction ON billing_invoices; ALTER TABLE billing_invoices DISABLE ROW LEVEL SECURITY', async () => {
      assert.deepEqual(await request(usage.accountPath + '/comparison'), usage.comparison);
    });

  assert.deepEqual(billingSnapshot(sql), baseline);
  assert.equal(crmSnapshot(), crmBefore);
  console.log(`${calls} standalone billing HTTP checks, 15 fixture cases, read-only repeatable-read transaction, and unchanged PoC 1 and billing snapshots verified.`);
}
