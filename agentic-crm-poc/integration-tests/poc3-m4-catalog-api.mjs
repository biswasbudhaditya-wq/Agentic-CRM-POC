import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_catalog_api_test_[a-z0-9_]+$/);
const root = process.env.CRM_API_URL;
const sql = (statement) => {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement],
    { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const before = sql(`SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),
  (SELECT count(*) FROM audit_events),(SELECT count(*) FROM product_offerings),
  (SELECT count(*) FROM product_offering_prices)`);
async function request(path, status = 200, body, token = process.env.CRM_TOOL_TOKEN) {
  const trace = randomUUID();
  const response = await fetch(root + path, { method: body ? 'POST' : 'GET', headers: {
    Authorization: token ? 'Bearer ' + token : '', 'X-CSR-Session': 'm4-catalog-test',
    'X-Correlation-Id': trace, ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
  const value = await response.json();
  assert.equal(response.status, status, `${path}: ${JSON.stringify(value)}`);
  assert.equal(response.headers.get('x-correlation-id'), trace);
  return value;
}
const one = async (ref) => {
  const page = await request('/api/catalog/offerings?offeringRef=' + ref + '&lifecycle=ALL');
  assert.equal(page.items.length, 1, ref);
  return page.items[0];
};

assert.equal((await request('/api/catalog/offerings', 401, undefined, '')).code, 'INVALID_CREDENTIALS');
assert.equal((await request('/api/catalog/offerings', 403, undefined, process.env.CRM_TRUSTED_ACTION_TOKEN)).code, 'FORBIDDEN');
assert.equal((await request('/api/catalog/offerings?role=UNKNOWN', 400)).code, 'INVALID_REQUEST');
assert.equal((await request('/api/catalog/offerings?role=ADDON&role=BASE_PLAN', 400)).code, 'INVALID_REQUEST');
assert.equal((await request('/api/catalog/offerings?asOf=2026-13-01', 400)).code, 'INVALID_REQUEST');
assert.equal((await request('/api/catalog/offerings?catalogRevision=UNKNOWN', 404)).code, 'CATALOG_NOT_FOUND');
const page = await request('/api/catalog/offerings?limit=2');
assert.equal(page.catalogRevision, 'CAT-DEMO-1');
assert.equal(page.items.length, 2);
assert.ok(page.nextCursor);
const next = await request('/api/catalog/offerings?limit=2&cursor=' + encodeURIComponent(page.nextCursor));
assert.equal(next.items.length, 2);
assert.ok(next.items[0].offeringRef > page.items[1].offeringRef);
assert.equal((await request('/api/catalog/offerings?limit=3&cursor=' + encodeURIComponent(page.nextCursor), 400)).code,
  'INVALID_REQUEST');

const old = await one('POST-OLD');
assert.equal(old.lifecycle, 'RETIRED');
assert.equal(old.validTo, '2026-12-01');
assert.equal((await request('/api/catalog/offerings?offeringRef=POST-OLD')).items.length, 0);
assert.equal((await request('/api/catalog/offerings?offeringRef=POST-OLD&lifecycle=RETIRED&asOf=2026-11-15')).items.length, 1);
assert.equal((await request('/api/catalog/offerings?offeringRef=POST-OLD&lifecycle=RETIRED&asOf=2026-12-01')).items.length, 0);
const post = await one('POST-499');
assert.equal(post.name, 'Connect 499');
assert.equal(post.characteristics.dataGb, 75);
assert.equal(post.charges[0].netAmount, '499.00');
assert.equal((await request('/api/catalog/offerings/' + post.id)).id, post.id);
assert.equal((await request('/api/catalog/offerings/' + randomUUID(), 404)).code, 'OFFERING_NOT_FOUND');
const both = await one('DATA10');
assert.deepEqual(both.charges.map((item) => [item.applicableConnectionType, item.period]).sort(),
  [['POSTPAID', 'MONTH'], ['PREPAID', '30_DAYS']]);
assert.equal((await request('/api/catalog/offerings?offeringRef=DATA10&connectionType=PREPAID')).items.length, 1);
assert.equal((await request('/api/catalog/offerings?offeringRef=ROAM-A&connectionType=PREPAID')).items.length, 0);
const post399 = await one('POST-399');
const allowed = await request('/api/catalog/offerings/' + post399.id + '/addons');
assert.deepEqual(allowed.items.map((item) => item.offering.offeringRef), ['DATA10', 'DATA25', 'OTT-P', 'ROAM-A']);
assert.ok(allowed.items.every((item) => item.maxQuantity === 1));
const global = await one('POST-799');
assert.deepEqual((await request('/api/catalog/offerings/' + global.id + '/addons')).items
  .map((item) => item.offering.offeringRef), ['DATA10', 'DATA25']);

const customerId = 'a0000000-0000-4000-8000-000000000001';
const accountId = 'a0000000-0000-4000-8002-000000000001';
const parent = await one('MOB-POST');
const roam = await one('ROAM-A');
const requestBody = (base, addons = [], extra = {}) => ({ customerId, accountId, catalogRevision: 'CAT-DEMO-1',
  configuration: { lines: [{ lineKey: 'L1', parentOfferingId: parent.id, baseOfferingId: base.id, addons }], ...extra } });
const valid = await request('/api/catalog/validate-configuration', 200, requestBody(post));
assert.equal(valid.eligible, true);
assert.match(valid.configurationDigest, /^[0-9a-f]{64}$/);
assert.equal((await request('/api/catalog/validate-configuration', 200, requestBody(post))).configurationDigest,
  valid.configurationDigest);
const withData = await request('/api/catalog/validate-configuration', 200,
  requestBody(post399, [{ offeringId: both.id, quantity: 1 }]));
assert.equal(withData.eligible, true);
const incompatible = await request('/api/catalog/validate-configuration', 200,
  requestBody(global, [{ offeringId: roam.id, quantity: 1 }]));
assert.equal(incompatible.eligible, false);
assert.ok(incompatible.violations.some((item) => item.code === 'ADDON_INCOMPATIBLE'));
assert.equal(incompatible.configurationDigest, null);
const duplicate = await request('/api/catalog/validate-configuration', 200,
  requestBody(post399, [{ offeringId: both.id, quantity: 1 }, { offeringId: both.id, quantity: 1 }]));
assert.ok(duplicate.violations.some((item) => item.code === 'DUPLICATE_ADDON'));
const excessive = await request('/api/catalog/validate-configuration', 200,
  requestBody(post399, [{ offeringId: both.id, quantity: 2 }]));
assert.ok(excessive.violations.some((item) => item.code === 'ADDON_QUANTITY'));
const preParent = await one('MOB-PRE');
const preBase = await one('PRE-349');
const wrongType = requestBody(preBase);
wrongType.configuration.lines[0].parentOfferingId = preParent.id;
assert.ok((await request('/api/catalog/validate-configuration', 200, wrongType)).violations
  .some((item) => item.code === 'ACCOUNT_TYPE'));
assert.ok((await request('/api/catalog/validate-configuration', 200, requestBody(old))).violations
  .some((item) => item.code === 'OFFERING_UNAVAILABLE'));
assert.equal((await request('/api/catalog/validate-configuration', 404,
  { ...requestBody(post), accountId: randomUUID() })).code, 'ACCOUNT_NOT_FOUND');
assert.equal((await request('/api/catalog/validate-configuration', 404,
  { ...requestBody(post), catalogRevision: 'CAT-NONE' })).code, 'CATALOG_NOT_FOUND');
assert.equal((await request('/api/catalog/validate-configuration', 400,
  { ...requestBody(post), recurringTotal: '1.00' })).code, 'INVALID_REQUEST');

const primary = await one('F899-P');
const member = await one('F899-M');
const family = requestBody(primary, [], { familyGroupRef: 'FAMILY-899', sharedDataAccepted: true,
  guaranteedLineQuotaRequired: false });
family.configuration.lines.push({ lineKey: 'L2', parentOfferingId: parent.id, baseOfferingId: member.id, addons: [] },
  { lineKey: 'L3', parentOfferingId: parent.id, baseOfferingId: member.id, addons: [] });
assert.equal((await request('/api/catalog/validate-configuration', 200, family)).eligible, true);
assert.ok((await request('/api/catalog/validate-configuration', 200,
  { ...family, configuration: { ...family.configuration, lines: family.configuration.lines.slice(0, 2) } })).violations
  .some((item) => item.code === 'FAMILY_LINE_COUNT'));
assert.ok((await request('/api/catalog/validate-configuration', 200,
  { ...family, configuration: { ...family.configuration, sharedDataAccepted: false } })).violations
  .some((item) => item.code === 'SHARED_DATA_REQUIRED'));
assert.ok((await request('/api/catalog/validate-configuration', 200,
  { ...family, configuration: { ...family.configuration, guaranteedLineQuotaRequired: true } })).violations
  .some((item) => item.code === 'LINE_QUOTA_UNSUPPORTED'));
assert.equal((await request('/api/catalog/validate-configuration', 400,
  { ...family, configuration: { ...family.configuration, sharedDataAccepted: undefined } })).code, 'INVALID_REQUEST');
const familyFour = requestBody(await one('F1199-P'), [], { familyGroupRef: 'FAMILY-1199',
  sharedDataAccepted: true, guaranteedLineQuotaRequired: false });
const memberFour = await one('F1199-M');
for (let line = 2; line <= 4; line++) {
  familyFour.configuration.lines.push({ lineKey: `L${line}`, parentOfferingId: parent.id,
    baseOfferingId: memberFour.id, addons: [] });
}
assert.equal((await request('/api/catalog/validate-configuration', 200, familyFour)).eligible, true);

assert.equal(sql(`SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM billing_accounts),
  (SELECT count(*) FROM audit_events),(SELECT count(*) FROM product_offerings),
  (SELECT count(*) FROM product_offering_prices)`), before);
sql(`BEGIN; INSERT INTO catalog_revisions (revision) VALUES ('CAT-TEST-2');
  INSERT INTO catalog_revision_offerings (catalog_revision,offering_id,offering_ref)
    VALUES ('CAT-TEST-2','${post.id}','POST-499');
  UPDATE catalog_revisions SET manifest_digest=repeat('f',64),published_at=now()
    WHERE revision='CAT-TEST-2'; COMMIT`);
assert.equal((await request('/api/catalog/validate-configuration', 409, requestBody(post))).code, 'CATALOG_CHANGED');
console.log('P3-M4 standalone catalog reads, scoped qualification, errors and no-write assertions passed.');
