import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m12_invoices_test_[a-z0-9_]+$/);
const agent = process.env.AGENT_TEST_BASE_URL;
const origin = process.env.CRM_UI_ORIGIN;
function sql(statement) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
const digest = 'SELECT (SELECT count(*) FROM billing_invoices),(SELECT count(*) FROM billing_invoice_lines),' +
  '(SELECT count(*) FROM billing_usage_events),(SELECT count(*) FROM billing_discount_applications),' +
  '(SELECT count(*) FROM billing_subscription_snapshots),(SELECT count(*) FROM billing_order_changes)';
const before = sql(digest);
const opened = await fetch(agent + '/session', { method: 'POST', headers: { Origin: origin } });
assert.equal(opened.status, 200);
const cookie = opened.headers.get('set-cookie').split(';')[0];
async function gateway(path, body, requestOrigin = origin) {
  const response = await fetch(agent + path, { method: body ? 'POST' : 'GET', headers: {
    Cookie: cookie, Origin: requestOrigin, ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(35000) });
  return [response.status, await response.json()];
}
async function select(ref) {
  const [, searched] = await gateway('/manual/customers?customerRef=' + ref);
  let [, workspace] = await gateway('/workspace');
  [, workspace] = await gateway('/workspace/selection', { contextVersion: workspace.contextVersion,
    kind: 'CUSTOMER', id: searched.items[0].id });
  const [, accounts] = await gateway('/manual/customers/' + searched.items[0].id + '/accounts');
  [, workspace] = await gateway('/workspace/selection', { contextVersion: workspace.contextVersion,
    kind: 'ACCOUNT', id: accounts.items[0].id });
  return workspace.contextVersion;
}
assert.equal((await gateway('/billing-analyses', { contextVersion: 0, objective: 'FULL_COMPARISON' }))[0], 409);
const version31 = await select('CRM-000031');
const analyze = (objective, category, version = version31) => gateway('/billing-analyses', {
  contextVersion: version, objective, ...(category ? { category } : {}),
});
const [fullStatus, full] = await analyze('FULL_COMPARISON');
assert.equal(fullStatus, 200);
assert.equal(full.mode, 'DETERMINISTIC');
assert.equal(full.modelCalls, 0);
assert.equal(full.status, 'EXPLAINED');
assert.equal(full.comparison.delta, '120.00');
assert.equal(full.explainedDelta, '120.00');
assert.equal(full.unexplainedDelta, '0.00');
assert.equal(full.findings[0].state, 'CONFIRMED');
assert.equal(full.priorityChangeRefs[0], full.findings[0].changeRef);
const [, targeted] = await analyze('CATEGORY', 'ROAMING_USAGE');
assert.equal(targeted.focusChangeRefs.length, 1);
assert.equal(targeted.focusDelta, '120.00');
assert.equal(targeted.gaps.length, 0);
const [, hypothetical] = await analyze('HYPOTHETICAL_EXCLUSION', 'ROAMING_USAGE');
assert.equal(hypothetical.hypothetical.excludedCurrentAmount, '120.00');
assert.equal(hypothetical.hypothetical.hypotheticalCurrentTotal, '600.00');
assert.equal(hypothetical.hypothetical.hypotheticalDelta, '0.00');
assert.match(hypothetical.hypothetical.label, /not an actual invoice/);
const [, unchangedCategory] = await analyze('HYPOTHETICAL_EXCLUSION', 'OTHER');
assert.equal(unchangedCategory.hypothetical.excludedCurrentAmount, '600.00');
assert.equal(unchangedCategory.hypothetical.hypotheticalCurrentTotal, '120.00');
assert.equal(unchangedCategory.hypothetical.hypotheticalDelta, '-480.00');
assert.equal((await analyze('HYPOTHETICAL_EXCLUSION'))[0], 400);
assert.equal((await analyze('FULL_COMPARISON', 'ROAMING_USAGE'))[0], 400);
assert.equal((await analyze('FULL_COMPARISON', undefined, version31 - 1))[0], 409);
assert.equal((await gateway('/billing-analyses', { contextVersion: version31, objective: 'FULL_COMPARISON' },
  'http://127.0.0.1:3001'))[0], 403);

const version43 = await select('CRM-000043');
const [partialStatus, partial] = await analyze('EVIDENCE_GAPS', undefined, version43);
assert.equal(partialStatus, 200);
assert.equal(partial.status, 'PARTIAL');
assert.equal(partial.unexplainedDelta, '0.00');
assert.equal(partial.gaps.length, 2);
assert.ok(partial.gaps.every((gap) => gap.category === 'OTHER'));
assert.equal(partial.modelCalls, 0);
assert.equal(sql(digest), before);
console.log('P3-M12 model-free rules, targeted category, evidence gaps, signed hypothetical, stale scope and no-write checks passed.');
