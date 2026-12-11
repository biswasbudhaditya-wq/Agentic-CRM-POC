import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_catalog(?:_upgrade)?_test_[a-z0-9_]+$/);
const psql = process.env.CRM_TEST_PSQL ?? 'psql';
function exec(statement, expectedError) {
  const result = spawnSync(psql, ['-X', '-w', '-h', '127.0.0.1', '-d', db,
    '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  if (expectedError) {
    assert.notEqual(result.status, 0, `Expected rejection: ${statement}`);
    assert.match(result.stderr, expectedError);
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

assert.equal(exec('SELECT current_database()'), db);
assert.equal(exec(`SELECT count(*) FROM information_schema.tables WHERE table_schema='public'
  AND table_name IN ('product_specifications','product_offerings','product_offering_prices',
    'product_eligibility_rules','product_compatibility_rules','catalog_revisions',
    'catalog_revision_offerings')`), '7');

const id = (n) => `'00000000-0000-4000-8000-${String(n).padStart(12, '0')}'`;
const spec = (n, ref, role, from = '2026-01-01', to = 'NULL') =>
  `INSERT INTO product_specifications (id,spec_ref,revision,name,role,valid_from,valid_to)
   VALUES (${id(n)},'${ref}',1,'${ref}','${role}','${from}',${to})`;
const offering = (n, ref, specId, type, from = '2026-01-01', to = 'NULL', revision = 1) =>
  `INSERT INTO product_offerings (id,offering_ref,revision,specification_id,name,lifecycle,valid_from,valid_to,connection_type)
   VALUES (${id(n)},'${ref}',${revision},${id(specId)},'${ref}','ACTIVE','${from}',${to},'${type}')`;
const price = (n, offeringId, amount, from = '2026-01-01', to = 'NULL') =>
  `INSERT INTO product_offering_prices (id,offering_id,charge_code,kind,amount,currency,period,tax_rate_bps,valid_from,valid_to)
   VALUES (${id(n)},${id(offeringId)},'MONTHLY','RECURRING',${amount},'INR','MONTH',1800,'${from}',${to})`;

exec(spec(1, 'BASE-SPEC', 'BASE_PLAN'));
exec(spec(2, 'ADDON-SPEC', 'ADDON'));
exec(spec(3, 'SUB-SPEC', 'SUBSCRIPTION'));
exec(offering(11, 'BASE-POST', 1, 'POSTPAID'));
exec(offering(12, 'ADDON-BOTH', 2, 'BOTH'));
exec(offering(13, 'BASE-PRE', 1, 'PREPAID'));
exec(offering(17, 'ADDON-DRAFT', 2, 'BOTH'));
exec(price(21, 11, '399.50'));
exec(`INSERT INTO product_eligibility_rules VALUES (${id(31)},${id(11)},'ACCOUNT_TYPE','{"type":"POSTPAID"}',1)`);
exec(`INSERT INTO product_compatibility_rules VALUES (${id(41)},${id(11)},${id(12)},1,1)`);
exec(`INSERT INTO product_compatibility_rules VALUES (${id(42)},${id(13)},${id(12)},1,1)`);

exec(spec(4, 'BAD-DATES', 'BASE_PLAN', '2026-02-01', "'2026-02-01'"), /check constraint/);
exec(offering(14, 'WRONG-BOTH', 1, 'BOTH'), /BOTH is allowed only/);
exec(offering(15, 'BASE-POST', 1, 'POSTPAID', '2026-06-01', "'2027-01-01'", 2), /overlaps another revision/);
exec(offering(16, 'OUTSIDE-SPEC', 1, 'POSTPAID', '2025-01-01'), /validity must fit/);
exec(price(22, 11, '12.345'), /check constraint/);
exec(price(23, 11, '-1'), /check constraint/);
exec(price(24, 11, '100', '2025-01-01'), /validity must fit/);
exec(`INSERT INTO product_offering_prices VALUES (${id(25)},${id(11)},'BAD-CURRENCY','RECURRING','POSTPAID',10,'USD','MONTH',0,'2026-01-01',NULL)`, /check constraint/);
exec(`INSERT INTO product_offering_prices VALUES (${id(26)},${id(11)},'BAD-PERIOD','ONE_TIME','POSTPAID',10,'INR','MONTH',0,'2026-01-01',NULL)`, /check constraint/);
exec(`INSERT INTO product_offering_prices VALUES (${id(28)},${id(11)},'BAD-TYPE','RECURRING','PREPAID',10,'INR','30_DAYS',0,'2026-01-01',NULL)`, /price connection type/);
exec(`INSERT INTO product_compatibility_rules VALUES (${id(43)},${id(12)},${id(11)},1,1)`, /compatibility requires/);
exec(`INSERT INTO product_eligibility_rules VALUES (${id(32)},${id(11)},'UNDEFINED','{}',1)`, /check constraint/);

exec("INSERT INTO catalog_revisions (revision) VALUES ('CAT-TEST-1')");
exec("UPDATE catalog_revisions SET manifest_digest=repeat('a',64),published_at=now() WHERE revision='CAT-TEST-1'", /cannot publish an empty/);
exec(`INSERT INTO catalog_revision_offerings VALUES ('CAT-TEST-1',${id(11)},'BASE-POST')`);
exec(`INSERT INTO catalog_revision_offerings VALUES ('CAT-TEST-1',${id(12)},'ADDON-BOTH')`);
exec(`INSERT INTO catalog_revision_offerings VALUES ('CAT-TEST-1',${id(11)},'OTHER-REF')`, /duplicate key|foreign key/);
exec("UPDATE catalog_revisions SET manifest_digest=repeat('a',64),published_at=now() WHERE revision='CAT-TEST-1'");
exec("UPDATE catalog_revisions SET manifest_digest=repeat('b',64) WHERE revision='CAT-TEST-1'", /immutable/);
exec(`UPDATE product_offering_prices SET amount=400 WHERE id=${id(21)}`, /immutable/);
exec(`UPDATE product_offering_prices SET offering_id=${id(13)}, applicable_connection_type='PREPAID'
  WHERE id=${id(21)}`, /immutable/);
exec(price(27, 12, '10'), /immutable/);
exec(`UPDATE product_offerings SET name='Changed' WHERE id=${id(11)}`, /immutable/);
exec(`UPDATE product_specifications SET name='Changed' WHERE id=${id(1)}`, /immutable/);
exec(`DELETE FROM product_eligibility_rules WHERE id=${id(31)}`, /immutable/);
exec(`UPDATE product_eligibility_rules SET offering_id=${id(13)} WHERE id=${id(31)}`, /immutable/);
exec(`DELETE FROM product_compatibility_rules WHERE id=${id(41)}`, /immutable/);
exec(`UPDATE product_compatibility_rules SET addon_offering_id=${id(17)} WHERE id=${id(41)}`, /immutable/);
exec(`DELETE FROM catalog_revision_offerings WHERE catalog_revision='CAT-TEST-1' AND offering_id=${id(11)}`, /immutable/);
exec(`DELETE FROM catalog_revisions WHERE revision='CAT-TEST-1'`, /immutable/);

assert.equal(exec(`SET ROLE agentic_crm_app; SELECT count(*) FROM product_offerings`), '4');
exec(`SET ROLE agentic_crm_app; INSERT INTO catalog_revisions (revision) VALUES ('NO-WRITE')`, /permission denied/);
assert.equal(exec(`SELECT has_table_privilege('agentic_crm_app','public.product_offerings','INSERT')`), 'f');
if (exec(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='agentic_crm_billing_reader')`) === 't') {
  assert.equal(exec(`SELECT has_table_privilege('agentic_crm_billing_reader','public.product_offerings','SELECT')`), 'f');
}
assert.equal(exec(`SELECT count(*) FROM product_offerings`), '4');
console.log('P3-M4 catalog schema: seven tables, valid definitions, negative constraints, published immutability and read-only app role passed.');
