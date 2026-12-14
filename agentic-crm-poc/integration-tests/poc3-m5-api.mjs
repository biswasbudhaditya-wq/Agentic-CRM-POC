import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m5_api_test_[a-z0-9_]+$/);
const root = process.env.CRM_API_URL;
const customer = 'a0000000-0000-4000-8000-000000000001';
const account = 'a0000000-0000-4000-8002-000000000001';
function sql(statement, expectedSuccess = true) {
  const run = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  assert.equal(run.status === 0, expectedSuccess, run.stderr);
  return run.stdout.trim();
}
const original = sql(`SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),
  (SELECT count(*) FROM audit_events),(SELECT count(*) FROM product_offerings)`);
assert.equal(original, '50|50|0|21');
assert.equal(sql("SELECT count(*) FROM quotes"), '0');

async function call(path, status, body, token = process.env.CRM_TOOL_TOKEN, session = 'm5-api-owner') {
  const trace = randomUUID();
  const response = await fetch(root + path, { method: body ? 'POST' : 'GET', headers: {
    Authorization: token ? 'Bearer ' + token : '', 'X-CSR-Session': session,
    'X-Correlation-Id': trace, ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(result));
  assert.equal(response.headers.get('x-correlation-id'), trace);
  return result;
}
const get = async (ref) => (await call('/api/catalog/offerings?offeringRef=' + ref + '&lifecycle=ALL', 200)).items[0];
const postParent = await get('MOB-POST');
const post499 = await get('POST-499');
const requestNeeds = (budget, basis, data, ott = 'BASIC', extra = {}) => ({ customerId: customer,
  accountId: account, catalogRevision: 'CAT-DEMO-1', needs: { version: 1, connectionType: 'POSTPAID',
    budget: { amount: budget, basis, hard: true }, allowSharedData: false,
    guaranteedLineQuotaRequired: false, lines: [{ lineKey: 'L1',
      dataGb: { value: data, hard: true }, ott: { value: ott, hard: true },
      voice: { value: 'DOMESTIC_UNLIMITED', hard: true } }], ...extra } });

assert.equal((await call('/api/catalog/match', 401, requestNeeds('600.00', 'RECURRING', 60), '')).code,
  'INVALID_CREDENTIALS');
assert.equal((await call('/api/catalog/match', 403, requestNeeds('600.00', 'RECURRING', 60),
  process.env.CRM_TRUSTED_ACTION_TOKEN)).code, 'FORBIDDEN');
const recommended = await call('/api/catalog/match', 200, requestNeeds('600.00', 'RECURRING', 60));
assert.equal(recommended.status, 'MATCHED');
assert.equal(recommended.candidates[0].label, 'POST-499');
assert.equal(recommended.candidates[0].price.recurringTotal, '588.82');
assert.equal(recommended.candidates[0].price.firstPeriodTotal, '647.82');
assert.ok(recommended.candidates.every((candidate) => Number(candidate.price.recurringTotal) <= 600));
// Independent small-case reference: enumerate every active individual postpaid base and its
// explicit compatible add-on subsets, then use the read-only quote calculator for eligible totals.
const basePage = await call('/api/catalog/offerings?connectionType=POSTPAID&role=BASE_PLAN&limit=50', 200);
const reference = [];
for (const base of basePage.items.filter((item) => !item.characteristics.familyGroupRef)) {
  const compatible = (await call('/api/catalog/offerings/' + base.id + '/addons', 200)).items;
  for (let mask = 0; mask < 1 << compatible.length; mask++) {
    const picked = compatible.filter((_, index) => mask & (1 << index)).map((item) => item.offering);
    if (picked.filter((item) => item.characteristics.addonCategory === 'DATA').length > 1) continue;
    const data = Number(base.characteristics.dataGb ?? 0) + picked.reduce((sum, item) =>
      sum + Number(item.characteristics.dataGb ?? 0), 0);
    const ott = [base, ...picked].some((item) => ['BASIC', 'PREMIUM'].includes(item.characteristics.ottTier));
    if (data < 60 || !ott) continue;
    const configuration = { lines: [{ lineKey: 'L1', parentOfferingId: postParent.id,
      baseOfferingId: base.id, addons: picked.map((item) => ({ offeringId: item.id, quantity: 1 })) }],
      familyGroupRef: null, sharedDataAccepted: null, guaranteedLineQuotaRequired: null };
    const price = await call('/api/catalog/quote-preview', 200, { customerId: customer, accountId: account,
      catalogRevision: 'CAT-DEMO-1', configuration });
    if (Number(price.recurringTotal) <= 600) reference.push(price);
  }
}
assert.ok(reference.length > 0);
reference.sort((a, b) => Number(a.recurringTotal) - Number(b.recurringTotal));
assert.equal(recommended.candidates[0].price.recurringTotal, reference[0].recurringTotal);
assert.equal(recommended.candidates[0].price.configurationDigest, reference[0].configurationDigest);
assert.equal((await call('/api/catalog/match', 200,
  requestNeeds('600.00', 'FIRST_PERIOD', 60))).status, 'NO_MATCH');
const softBudget = requestNeeds('400.00', 'RECURRING', 60);
softBudget.needs.budget.hard = false;
const softResult = await call('/api/catalog/match', 200, softBudget);
assert.equal(softResult.status, 'MATCHED');
assert.ok(softResult.candidates[0].unmetPreferences.includes('PREFERRED_BUDGET'));
const softRoaming = requestNeeds('600.00', 'RECURRING', 60);
softRoaming.needs.lines[0].roaming = { required: true, zone: 'DEMO_A', days: 10, dataGb: 5, hard: false };
const softRoamingResult = await call('/api/catalog/match', 200, softRoaming);
assert.ok(softRoamingResult.candidates[0].unmetPreferences.includes('L1:ROAMING'));
const essential = await call('/api/catalog/match', 200, requestNeeds('400.00', 'RECURRING', 15, 'NONE'));
assert.equal(essential.candidates[0].label, 'POST-299');
assert.equal(essential.candidates[0].price.recurringTotal, '352.82');
const correction = await call('/api/catalog/match', 200, requestNeeds('600.00', 'RECURRING', 60, 'NONE'));
assert.equal(correction.candidates[0].label, 'POST-399 + DATA10');
assert.equal(correction.candidates[0].price.recurringTotal, '587.64');
assert.equal((await call('/api/catalog/match', 200, {
  ...requestNeeds('600.00', 'RECURRING', 60), needs: {
    ...requestNeeds('600.00', 'RECURRING', 60).needs, budget: null,
  },
})).status, 'NEEDS_CLARIFICATION');
assert.equal((await call('/api/catalog/match', 400,
  requestNeeds('600', 'RECURRING', 60))).code, 'INVALID_REQUEST');
assert.equal((await call('/api/catalog/match', 409,
  { ...requestNeeds('600.00', 'RECURRING', 60), catalogRevision: 'CAT-OLD' })).code, 'CATALOG_CHANGED');
assert.equal((await call('/api/catalog/match', 404,
  { ...requestNeeds('600.00', 'RECURRING', 60), accountId: randomUUID() })).code, 'ACCOUNT_NOT_FOUND');

const familyNeeds = requestNeeds('1100.00', 'RECURRING', 70, 'NONE', {
  allowSharedData: true, lines: [70, 30, 20].map((data, index) => ({ lineKey: 'L' + (index + 1),
    dataGb: { value: data, hard: true }, voice: { value: 'DOMESTIC_UNLIMITED', hard: true } })),
});
const family = await call('/api/catalog/match', 200, familyNeeds);
assert.equal(family.status, 'MATCHED');
assert.equal(family.candidates[0].label, 'FAMILY-899');
assert.equal(family.candidates[0].price.recurringTotal, '1060.82');
assert.equal(family.candidates[0].price.firstPeriodTotal, '1237.82');
assert.equal((await call('/api/catalog/match', 200, { ...familyNeeds,
  needs: { ...familyNeeds.needs, guaranteedLineQuotaRequired: true } })).status, 'NO_MATCH');

const config = { lines: [{ lineKey: 'L1', parentOfferingId: postParent.id,
  baseOfferingId: post499.id, addons: [] }], familyGroupRef: null,
  sharedDataAccepted: null, guaranteedLineQuotaRequired: null };
const quoteBody = { customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1', configuration: config,
  needsVersion: 1 };
const preview = await call('/api/catalog/quote-preview', 200,
  { customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1', configuration: config });
assert.equal(preview.recurringTotal, '588.82');
assert.equal(preview.oneTimeTotal, '59.00');
assert.equal(preview.firstPeriodTotal, '647.82');
assert.equal(preview.components.find((item) => item.chargeCode === 'RENTAL').taxAmount, '89.82');
assert.equal(sql('SELECT count(*) FROM quotes'), '0');
assert.equal((await call('/api/quotes', 403, quoteBody)).code, 'FORBIDDEN');
assert.equal((await call('/api/quotes', 400, { ...quoteBody, recurringTotal: '1.00' },
  process.env.CRM_TRUSTED_ACTION_TOKEN)).code, 'INVALID_REQUEST');
const saved = await call('/api/quotes', 201, quoteBody, process.env.CRM_TRUSTED_ACTION_TOKEN);
assert.match(saved.quoteRef, /^QT-\d{6,}$/);
assert.equal(saved.price.firstPeriodTotal, '647.82');
assert.equal(saved.configurationDigest, preview.configurationDigest);
assert.equal((await call('/api/quotes/' + saved.id, 200)).quoteRef, saved.quoteRef);
assert.equal((await call('/api/quotes/' + saved.id, 404, undefined,
  process.env.CRM_TOOL_TOKEN, 'different-session')).code, 'RESOURCE_NOT_FOUND');
const [preCustomer, preAccount] = sql("SELECT customer_id,id FROM billing_accounts WHERE account_ref='BA-000002'").split('|');
sql(`UPDATE billing_accounts SET account_type='PREPAID' WHERE id='${preAccount}'`);
const prepaidNeeds = requestNeeds('600.00', 'RECURRING', 60);
prepaidNeeds.customerId = preCustomer;
prepaidNeeds.accountId = preAccount;
prepaidNeeds.needs.connectionType = 'PREPAID';
const prepaid = await call('/api/catalog/match', 200, prepaidNeeds);
assert.equal(prepaid.candidates[0].label, 'PRE-499');
assert.equal(prepaid.candidates[0].price.recurringPeriod, '30_DAYS');
assert.equal(prepaid.candidates[0].price.recurringTotal, '588.82');
const prepaidQuote = await call('/api/catalog/quote-preview', 200, { customerId: preCustomer,
  accountId: preAccount, catalogRevision: 'CAT-DEMO-1', configuration: prepaid.candidates[0].configuration });
assert.equal(prepaidQuote.firstPeriodTotal, '647.82');
sql(`UPDATE billing_accounts SET account_type='POSTPAID' WHERE id='${preAccount}'`);
assert.equal(sql('SELECT count(*) FROM quotes'), '1');
assert.equal(sql('SELECT count(*) FROM quote_items'), '2');
assert.equal(sql('SELECT count(*) FROM quote_price_components'), '2');
sql(`UPDATE quotes SET recurring_total=1.00 WHERE id='${saved.id}'`, false);
assert.equal(sql(`SELECT recurring_total::text FROM quotes WHERE id='${saved.id}'`), '588.82');
assert.equal(sql(`SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),
  (SELECT count(*) FROM audit_events),(SELECT count(*) FROM product_offerings)`), original);
console.log('P3-M5 deterministic matching, exact tax/fee pricing, family, trusted quote and immutable snapshot passed.');
