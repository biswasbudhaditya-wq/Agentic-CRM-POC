import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../database/seed/poc2_billing_expected.json', import.meta.url)));
const seed = 'database/seed/seed_poc2_billing.sql';
const reader = 'agentic_crm_billing_reader';
const amounts = {
  invoices: ['total_amount'], charge_components: [], invoice_lines: ['amount'],
  usage_events: ['billed_amount'], discount_applications: ['credit_amount'],
  order_changes: ['from_monthly_amount', 'to_monthly_amount'], subscription_snapshots: ['monthly_amount'],
};
const components = ['base', 'roaming', 'discount', 'plan', 'other', 'offset'];
const categories = ['OTHER', 'ROAMING_USAGE', 'DISCOUNT', 'RECURRING', 'OTHER', 'OTHER'];
const [invoices, chargeComponents, lines, usage, discounts, orders, snapshots] = Object.keys(amounts);

function cents(value = '0.00') {
  assert.match(value, /^-?\d+\.\d{2}$/);
  return BigInt(value.replace('.', ''));
}

function money(value) {
  const digits = (value < 0n ? -value : value).toString().padStart(3, '0');
  return (value < 0n ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

function sum(rows, amount) {
  return rows.reduce((total, row) => total + cents(row[amount]), 0n);
}

function fixtureId(family, scenario, slot) {
  return `b2000000-0000-4000-${family}-${String(scenario).padStart(6, '0')}${String(slot).padStart(6, '0')}`;
}

export function billingSnapshot(sql) {
  const projections = Object.entries(amounts).map(([table, numeric]) => {
    const strings = numeric.length ? ' || jsonb_build_object(' + numeric.map((field) => `'${field}', ${field}::text`).join(', ') + ')' : '';
    return `'${table}', (SELECT coalesce(jsonb_agg(to_jsonb(r)${strings} ORDER BY id), '[]') FROM public.billing_${table} AS r)`;
  });
  return JSON.parse(sql(`SET ROLE ${reader}; SELECT jsonb_build_object(${projections.join(', ')});`));
}

function verifySources(records, expected, scenario) {
  const [events, credits, orderRows, plans] = [usage, discounts, orders, snapshots].map((table) => records[table]);
  assert.deepEqual(events.map(({ id, billed_amount }) => [id, billed_amount]),
    (expected.usage ?? []).map((amount, index) => [fixtureId(8004, scenario, index + 1), amount]));
  assert.deepEqual(credits.map(({ id, credit_amount }) => [id, credit_amount]),
    expected.discount === undefined ? [] : [[fixtureId(8005, scenario, 1), expected.discount]]);
  assert.deepEqual(orderRows.map(({ id, status }) => [id, status]),
    expected.order === undefined ? [] : [[fixtureId(8006, scenario, 1), expected.order]]);
  assert.deepEqual(plans.map(({ id, monthly_amount }) => [id, monthly_amount]),
    (expected.snapshots ?? []).map((amount, index) => [fixtureId(8007, scenario, index + 1), amount]));
  if (expected.snapshots) {
    assert.equal(plans[0].order_change_id, null);
    assert.equal(plans[1].order_change_id, orderRows[0]?.id ?? null);
  }
}

function verifiedCauses(records, previous, current, pairs) {
  return Object.entries(pairs).filter(([component, [before, after]]) => {
    if (component === 'roaming') {
      return [[before, previous], [after, current]].every(([line, invoice]) => {
        if (!line) return true;
        const events = records[usage].filter((event) => event.invoice_line_id === line.id);
        return events.length > 0 && sum(events, 'billed_amount') === cents(line.amount)
          && events.every((event) => event.occurred_on >= invoice.period_start && event.occurred_on < invoice.period_end_exclusive);
      });
    }
    if (component === 'discount') {
      return before && !after && records[discounts].some((credit) => credit.invoice_line_id === before.id
        && credit.credit_amount === before.amount && credit.valid_from <= previous.period_start
        && credit.valid_until_exclusive >= previous.period_end_exclusive && credit.valid_until_exclusive <= current.period_start);
    }
    if (component === 'plan') {
      const [oldPlan, newPlan] = [before, after].map((line) => records[snapshots].find((snapshot) =>
        snapshot.invoice_id === line?.invoice_id && snapshot.component_id === line?.component_id));
      return oldPlan && newPlan && oldPlan.monthly_amount === before.amount && newPlan.monthly_amount === after.amount
        && oldPlan.effective_from <= previous.period_start && newPlan.effective_from === current.period_start
        && records[orders].some((order) => order.id === newPlan.order_change_id && order.status === 'COMPLETED'
          && order.effective_on === current.period_start && order.from_monthly_amount === before.amount
          && order.to_monthly_amount === after.amount);
    }
    return false;
  }).map(([component]) => component);
}

function verifyCase(records, expected, scenario) {
  verifySources(records, expected.sources, scenario);
  const invoiceTotals = (status) => Object.fromEntries(records[invoices].filter((invoice) => invoice.status === status)
    .map(({ period_start, total_amount }) => [period_start, total_amount]));
  assert.deepEqual(invoiceTotals('FINALIZED'), expected.invoices);
  assert.deepEqual(invoiceTotals('DRAFT'), expected.drafts ?? {});
  for (const invoice of records[invoices]) {
    assert.equal(invoice.currency, manifest.currency);
    assert.equal(invoice.invoice_ref, `P2-INV-${String(scenario).padStart(2, '0')}-${invoice.period_start.slice(0, 7).replace('-', '')}`);
    assert.equal(sum(records[lines].filter((line) => line.invoice_id === invoice.id), 'amount'), cents(invoice.total_amount));
  }
  for (const { id, category } of records[chargeComponents]) {
    const slot = categories.findIndex((_, index) => id === fixtureId(8002, scenario, index + 1));
    assert.equal(category, categories[slot]);
  }

  const [previous, current] = records[invoices].filter((invoice) => invoice.status === 'FINALIZED')
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  const unavailable = !current ? 'MISSING_INVOICE'
    : previous.period_end_exclusive !== current.period_start ? 'NONCONSECUTIVE_PERIODS' : null;
  if (unavailable) {
    assert.equal(expected.status, 'INCONCLUSIVE');
    assert.equal(expected.reason, unavailable);
    assert.deepEqual([expected.changes, expected.delta, expected.explainedDelta, expected.unexplainedDelta], [null, null, null, null]);
    return;
  }

  const changeLines = Object.fromEntries(components.map((component, index) => [component, [previous, current].map((invoice) =>
    records[lines].find((line) => line.invoice_id === invoice.id && line.component_id === fixtureId(8002, scenario, index + 1)))]));
  assert.deepEqual(records[chargeComponents].map(({ id }) => id),
    components.flatMap((component, index) => changeLines[component].some(Boolean) ? [fixtureId(8002, scenario, index + 1)] : []));
  const changes = Object.fromEntries(Object.entries(changeLines).flatMap(([component, [before, after]]) => {
    const change = cents(after?.amount) - cents(before?.amount);
    return change === 0n ? [] : [[component, [before?.amount ?? '0.00', after?.amount ?? '0.00', money(change)]]];
  }));
  assert.deepEqual(changes, expected.changes);
  const delta = cents(current.total_amount) - cents(previous.total_amount);
  assert.equal(money(delta), expected.delta);
  assert.equal(Object.values(changes).reduce((total, change) => total + cents(change[2]), 0n), delta);
  if (delta <= 0n) {
    assert.equal(expected.status, 'NO_INCREASE');
    assert.equal(expected.reason, delta === 0n ? 'NO_DISCREPANCY' : 'BILL_DECREASED');
    assert.deepEqual([expected.confirmed, expected.explainedDelta, expected.unexplainedDelta], [[], null, null]);
    return;
  }

  const confirmed = verifiedCauses(records, previous, current,
    Object.fromEntries(Object.keys(changes).map((component) => [component, changeLines[component]])));
  const explained = confirmed.reduce((total, component) => total + cents(changes[component][2]), 0n);
  assert.deepEqual(confirmed, expected.confirmed);
  assert.equal(money(explained), expected.explainedDelta);
  assert.equal(money(delta - explained), expected.unexplainedDelta);
  assert.equal(expected.status, confirmed.length === Object.keys(changes).length ? 'EXPLAINED' : 'PARTIAL');
}

function checkConstraints(psql) {
  const invoice = fixtureId(8001, 1, 2);
  const component = fixtureId(8002, 1, 2);
  const planSnapshot = fixtureId(8007, 3, 2);
  const row = (id) => `WHERE id = '${id}'`;
  const probes = [
    ['23505', `INSERT INTO billing_invoices SELECT '${fixtureId(8001, 1, 9)}', billing_account_id, 'DUPLICATE',
      period_start, period_end_exclusive, status, currency, total_amount FROM billing_invoices ${row(invoice)}`],
    ['23514', `UPDATE billing_invoices SET currency = 'USD' ${row(invoice)}`],
    ['23514', `UPDATE billing_invoices SET period_end_exclusive = DATE '2026-11-02' ${row(invoice)}`],
    ['23514', `UPDATE billing_usage_events SET billed_amount = -1 ${row(fixtureId(8004, 1, 1))}`],
    ['23514', `UPDATE billing_discount_applications SET valid_until_exclusive = valid_from ${row(fixtureId(8005, 2, 1))}`],
    ['23514', `UPDATE billing_order_changes SET completed_on = NULL ${row(fixtureId(8006, 3, 1))}`],
    ['23503', `UPDATE billing_invoice_lines SET invoice_id = '${fixtureId(8001, 2, 2)}' ${row(fixtureId(8003, 1, 202))}`],
    ['23503', `UPDATE billing_invoice_lines SET component_id = '${fixtureId(8002, 4, 2)}' ${row(fixtureId(8003, 1, 202))}`],
    ['23503', `UPDATE billing_usage_events SET invoice_line_id = '${fixtureId(8003, 4, 202)}' ${row(fixtureId(8004, 1, 1))}`],
    ['23503', `UPDATE billing_discount_applications SET invoice_line_id = '${fixtureId(8003, 4, 201)}' ${row(fixtureId(8005, 2, 1))}`],
    ['23503', `UPDATE billing_subscription_snapshots SET order_change_id = '${fixtureId(8006, 5, 1)}' ${row(planSnapshot)}`],
    ['23503', `UPDATE billing_order_changes SET component_id = '${component}' ${row(fixtureId(8006, 3, 1))}`],
  ];
  for (const [code, statement] of probes) {
    assert.throws(() => psql(['-c', `BEGIN; ${statement}; ROLLBACK;`]), new RegExp(`ERROR: +${code}:`), statement);
  }
  console.log(`${probes.length} PostgreSQL constraint probes passed.`);
}

export function verifyBillingFixtures(sql, snapshot) {
  const cases = Object.entries(manifest.cases);
  assert.equal(new Set(snapshot[invoices].map((invoice) => invoice.billing_account_id)).size, cases.length);
  const verified = {};
  for (const [name, expected] of cases) {
    const binding = sql(`SET ROLE ${reader}; SELECT a.id || '|' || c.id FROM public.customers AS c
      JOIN public.billing_accounts AS a ON a.customer_id = c.id
      WHERE a.account_ref = '${expected.accountRef}' AND a.status = 'ACTIVE'
        AND c.customer_ref = 'CRM-${expected.accountRef.slice(3)}' AND c.full_name <> '' AND c.mobile <> '';`);
    assert.match(binding, /^[0-9a-f-]{36}\|[0-9a-f-]{36}$/, name);
    const [account, customer] = binding.split('|');
    const records = Object.fromEntries(Object.entries(snapshot).map(([table, rows]) =>
      [table, rows.filter((row) => row.billing_account_id === account)]));
    try {
      verifyCase(records, expected, Number(expected.accountRef.slice(3)) - 30);
    } catch (error) {
      throw new Error(`${name}: ${error.message}`, { cause: error });
    }
    verified[name] = { account, customer, records };
  }
  return verified;
}

export function verifyPoc2M2(sql, psql) {
  psql(['-1', '-f', seed]);
  const before = billingSnapshot(sql);
  psql(['-1', '-f', seed]);
  assert.deepEqual(billingSnapshot(sql), before);
  const verified = verifyBillingFixtures(sql, before);
  assert.throws(() => psql(['-1', '-c', "UPDATE public.billing_invoices SET total_amount = 601.00 WHERE invoice_ref = 'P2-INV-01-202609'",
    '-f', seed]), /Existing records conflict with canonical PoC 2 fixtures in billing_invoices/);
  assert.deepEqual(billingSnapshot(sql), before);
  console.log(`PoC 2 fixture v${manifest.fixtureVersion}: ${Object.keys(verified).length} scenarios verified, including successful reseed and drift rollback.`);

  checkConstraints(psql);
  const restricted = ['customers', 'billing_accounts', 'customer_addresses', 'registration_drafts', 'creation_transactions',
    'audit_events', ...Object.keys(amounts).map((table) => 'billing_' + table)];
  assert.equal(sql(`SELECT count(*) FROM (VALUES ${restricted.map((table) => `('public.${table}')`).join(', ')}) AS tables(name)
    WHERE has_table_privilege('${reader}', name, 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
       OR has_any_column_privilege('${reader}', name, 'INSERT,UPDATE,REFERENCES')`), '0');
  assert.equal(sql(`SELECT has_schema_privilege('${reader}', 'public', 'CREATE')`), 'f');
  for (const statement of [
    'UPDATE billing_invoices SET status = status', 'DELETE FROM billing_usage_events',
    'INSERT INTO audit_events DEFAULT VALUES', 'SELECT identity_ref FROM customers', 'SELECT * FROM registration_drafts',
  ]) {
    assert.throws(() => psql(['-c', `BEGIN; SET ROLE ${reader}; ${statement}; ROLLBACK;`]), /ERROR: +42501:/, statement);
  }
  assert.deepEqual(billingSnapshot(sql), before);
  console.log(`Billing reader verified across ${restricted.length} tables. Writes and restricted reads were denied.`);
  return before;
}
