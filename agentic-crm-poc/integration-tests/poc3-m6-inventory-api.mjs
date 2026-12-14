import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m6_read_test_[a-z0-9_]+$/);
const root = process.env.CRM_API_URL;
const customer = 'a0000000-0000-4000-8000-000000000001';
const customer2 = 'a0000000-0000-4000-8000-000000000002';
const familyCustomer = 'a0000000-0000-4000-8000-000000000003';
const familyAccount = 'a0000000-0000-4000-8002-000000000003';
const account = 'a0000000-0000-4000-8002-000000000001';
const account2 = '60000000-0000-4000-8000-000000009001';
const parent = '60000000-0000-4000-8000-000000000101';
const path = (c, a) => `/api/customers/${c}/accounts/${a}/subscriptions`;
function sql(statement) {
  const result = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql', ['-X', '-w', '-h', '127.0.0.1',
    '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function call(route, expected, token = process.env.CRM_TOOL_TOKEN) {
  const trace = randomUUID();
  const response = await fetch(root + route, { headers: { Authorization: token ? 'Bearer ' + token : '',
    'X-CSR-Session': 'm6-read-owner', 'X-Correlation-Id': trace }, signal: AbortSignal.timeout(10000) });
  const body = await response.json();
  assert.equal(response.status, expected, route + ': ' + JSON.stringify(body));
  assert.equal(response.headers.get('x-correlation-id'), trace);
  return body;
}
assert.equal(sql('SELECT count(*) FROM product_inventory'), '14');
assert.equal((await call(path(customer, account), 401, '')).code, 'INVALID_CREDENTIALS');
assert.equal((await call(path(customer, account), 403, process.env.CRM_TRUSTED_ACTION_TOKEN)).code, 'FORBIDDEN');
const first = await call(path(customer, account) + '?limit=1', 200);
assert.equal(first.items.length, 1);
assert.ok(first.nextCursor);
const second = await call(path(customer, account) + '?limit=1&cursor=' + encodeURIComponent(first.nextCursor), 200);
assert.equal(second.items.length, 1);
assert.equal(second.nextCursor, null);
assert.notEqual(first.items[0].id, second.items[0].id);
const detail = await call(path(customer, account) + '/' + parent, 200);
assert.match(detail.productRef, /^PRD-[0-9]{6,}$/);
assert.equal(detail.basePlan.offeringRef, 'POST-499');
assert.equal(detail.basePlan.agreedPrices[0].grossAmount, '554.60');
assert.equal(detail.products.length, 3);
assert.ok(detail.products.some((item) => item.offeringRef === 'POST-399' && item.status === 'TERMINATED' && item.activeTo));
assert.ok(detail.products.some((item) => item.offeringRef === 'DATA10' && item.status === 'ACTIVE'));
assert.equal(detail.catalogRevision, 'CAT-DEMO-1');
assert.equal((await call(path(customer, account2), 200)).items.length, 1);
assert.equal((await call(path(customer2, 'a0000000-0000-4000-8002-000000000002'), 200)).items.length, 0);
const family = await call(path(familyCustomer, familyAccount), 200);
assert.equal(family.items.length, 3);
assert.deepEqual(family.items.map((item) => item.familyMemberRole).sort(), ['MEMBER', 'MEMBER', 'PRIMARY']);
assert.ok(family.items.every((item) => item.familyGroupRef === 'FAMILY-899'));
const primary = family.items.find((item) => item.familyMemberRole === 'PRIMARY');
assert.equal(primary.basePlan.offeringRef, 'F899-P');
assert.equal(primary.basePlan.agreedPrices[0].grossAmount, '1060.82');
assert.ok(family.items.filter((item) => item.familyMemberRole === 'MEMBER')
  .every((item) => item.basePlan.offeringRef === 'F899-M' &&
    item.basePlan.agreedPrices[0].grossAmount === '0.00'));
assert.equal((await call(path(customer, account) + '/' + primary.id, 404)).code, 'RESOURCE_NOT_FOUND');
assert.equal((await call(path(customer, account2) + '/' + parent, 404)).code, 'RESOURCE_NOT_FOUND');
assert.equal((await call(path(customer2, account), 404)).code, 'ACCOUNT_NOT_FOUND');
assert.equal((await call(path(customer, account2) + '?cursor=' + encodeURIComponent(first.nextCursor), 400)).code,
  'INVALID_REQUEST');
assert.equal((await call(path(customer, account) + '?limit=0', 400)).code, 'INVALID_REQUEST');
assert.equal((await call(path(customer, account) + '?unexpected=1', 400)).code, 'INVALID_REQUEST');

// Publish a later, differently priced catalog definition; operational agreed terms stay fixed.
sql(`BEGIN;
  INSERT INTO product_specifications (id,spec_ref,revision,name,role,valid_from)
    VALUES ('60000000-0000-4000-8000-000000000801','PLAN-POST-NEW',1,'New plan','BASE_PLAN','2026-12-01');
  INSERT INTO product_offerings (id,offering_ref,revision,specification_id,name,lifecycle,
    valid_from,connection_type)
    VALUES ('60000000-0000-4000-8000-000000000802','POST-NEW',1,
      '60000000-0000-4000-8000-000000000801','New 549','ACTIVE','2026-12-01','POSTPAID');
  INSERT INTO product_offering_prices (id,offering_id,charge_code,kind,applicable_connection_type,
    amount,currency,period,tax_rate_bps,valid_from)
    VALUES ('60000000-0000-4000-8000-000000000803',
      '60000000-0000-4000-8000-000000000802','RENTAL','RECURRING','POSTPAID',549,'INR','MONTH',1800,'2026-12-01');
  INSERT INTO catalog_revisions (revision) VALUES ('CAT-DEMO-2');
  INSERT INTO catalog_revision_offerings (catalog_revision,offering_id,offering_ref)
    VALUES ('CAT-DEMO-2','60000000-0000-4000-8000-000000000802','POST-NEW');
  UPDATE catalog_revisions SET manifest_digest=repeat('b',64),published_at=now()
    WHERE revision='CAT-DEMO-2'; COMMIT;`);
const historical = await call(path(customer, account) + '/' + parent, 200);
assert.equal(historical.catalogRevision, 'CAT-DEMO-1');
assert.equal(historical.basePlan.agreedPrices[0].grossAmount, '554.60');
assert.equal(sql('SELECT count(*) FROM product_inventory'), '14');
assert.equal(sql('SELECT count(*) FROM quotes'), '0');
console.log('P3-M6 scoped reads, pagination, historical assignments and catalog-change price snapshot passed.');
