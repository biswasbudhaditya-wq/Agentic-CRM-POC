import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m6_(?:schema|upgrade)_test_[a-z0-9_]+$/);
const psql = process.env.CRM_TEST_PSQL ?? 'psql';
function sql(statement, failure) {
  const run = spawnSync(psql, ['-X', '-w', '-h', '127.0.0.1', '-d', db,
    '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  if (failure) {
    assert.notEqual(run.status, 0, `Expected rejection: ${statement}`);
    assert.match(run.stderr, failure);
    return;
  }
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}
assert.equal(sql('SELECT current_database()'), db);
assert.equal(sql(`SELECT count(*) FROM information_schema.tables WHERE table_schema='public'
  AND table_name IN ('product_inventory','product_relationships','product_characteristics',
    'product_prices','subscription_groups','subscription_group_members')`), '6');
assert.equal(sql("SELECT count(*) FROM product_inventory"), '0');
assert.equal(sql("SELECT has_table_privilege('agentic_crm_app','product_inventory','SELECT') || '|' || has_table_privilege('agentic_crm_app','product_inventory','INSERT')"), 'true|false');

const id = (n) => `'60000000-0000-4000-8000-${String(n).padStart(12, '0')}'`;
const customer = (n) => `'a0000000-0000-4000-8000-${String(n).padStart(12, '0')}'`;
const account = (n) => `'a0000000-0000-4000-8002-${String(n).padStart(12, '0')}'`;
const at = "'2026-12-12T10:00:00Z'";
function product(n, role, offering, owner = 1, status = 'ACTIVE') {
  return `INSERT INTO product_inventory
    (id,role,customer_id,billing_account_id,offering_id,catalog_revision,status,active_from)
    SELECT ${id(n)},'${role}',${customer(owner)},${account(owner)},o.id,'CAT-DEMO-1',
      '${status}',${status === 'ACTIVE' ? at : 'NULL'}
    FROM product_offerings o WHERE o.offering_ref='${offering}' AND o.revision=1;`;
}
function link(parent, child, role, owner = 1) {
  return `INSERT INTO product_relationships
    (parent_id,child_id,customer_id,billing_account_id,relation,effective_from)
    VALUES (${id(parent)},${id(child)},${customer(owner)},${account(owner)},'${role}',${at});`;
}
sql(`BEGIN; ${product(1, 'SUBSCRIPTION', 'MOB-POST')}
  ${product(2, 'BASE_PLAN', 'POST-499')}
  ${product(3, 'ADDON', 'DATA10')}
  ${link(1, 2, 'BASE_PLAN')}
  ${link(1, 3, 'ADDON')}
  INSERT INTO product_prices (product_id,charge_code,kind,net_amount,tax_amount,gross_amount,period,tax_rate_bps)
    VALUES (${id(2)},'RENTAL','RECURRING',499.00,89.82,588.82,'MONTH',1800);
  COMMIT;`);
assert.equal(sql('SELECT count(*) FROM product_inventory'), '3');
assert.equal(sql(`SELECT count(*) FROM product_relationships WHERE parent_id=${id(1)}`), '2');
assert.equal(sql(`SELECT gross_amount FROM product_prices WHERE product_id=${id(2)}`), '588.82');
assert.equal(sql(`SELECT count(*) FROM product_inventory WHERE product_ref ~ '^PRD-[0-9]{6,}$'`), '3');

sql(`BEGIN; ${product(4, 'ADDON', 'DATA25')} COMMIT;`, /orphan product child/);
sql(`BEGIN; ${product(5, 'SUBSCRIPTION', 'MOB-POST')} COMMIT;`, /exactly one active base plan/);
sql(`BEGIN; ${product(6, 'ADDON', 'DATA25', 2)}
  ${link(1, 6, 'ADDON', 2)} COMMIT;`, /foreign key|different scope/);
sql(`BEGIN; ${product(7, 'BASE_PLAN', 'POST-399')}
  ${link(1, 7, 'BASE_PLAN')} COMMIT;`, /exactly one active base plan/);
sql(`BEGIN; ${product(8, 'ADDON', 'DATA25')}
  ${link(2, 8, 'ADDON')} COMMIT;`, /invalid product relationship roles/);
sql(product(9, 'ADDON', 'POST-399'), /product role differs/);
sql(product(11, 'BASE_PLAN', 'PRE-499'), /billing account type/);
sql(`BEGIN;
  INSERT INTO catalog_revisions (revision) VALUES ('CAT-M6-DRAFT');
  INSERT INTO catalog_revision_offerings (catalog_revision,offering_id,offering_ref)
    SELECT 'CAT-M6-DRAFT',id,offering_ref FROM product_offerings WHERE offering_ref='MOB-POST';
  INSERT INTO product_inventory (id,role,customer_id,billing_account_id,offering_id,catalog_revision,status,active_from)
    SELECT ${id(15)},'SUBSCRIPTION',${customer(1)},${account(1)},id,'CAT-M6-DRAFT','ACTIVE',${at}
    FROM product_offerings WHERE offering_ref='MOB-POST';
  COMMIT;`, /published catalog revision/);
sql(`BEGIN; ${product(12, 'SUBSCRIPTION', 'MOB-POST')}
  ${product(13, 'BASE_PLAN', 'POST-799')}
  ${product(14, 'ADDON', 'OTT-P')}
  ${link(12, 13, 'BASE_PLAN')}
  ${link(12, 14, 'ADDON')}
  COMMIT;`, /add-on lacks base-plan compatibility/);
sql(`INSERT INTO product_inventory (id,role,customer_id,billing_account_id,offering_id,catalog_revision,status)
  SELECT ${id(10)},'SUBSCRIPTION',${customer(1)},${account(1)},id,'CAT-DEMO-1','ACTIVE'
  FROM product_offerings WHERE offering_ref='MOB-POST'`, /check constraint/);
sql(`UPDATE product_prices SET gross_amount=1 WHERE product_id=${id(2)}`, /immutable/);
const quoteSource = `
  INSERT INTO quotes (id,owner_ref,customer_id,account_id,catalog_revision,configuration_digest,
    configuration,price,recurring_period,recurring_total,one_time_total,first_period_total,expires_at)
    VALUES (${id(50)},'m6-fixture',${customer(1)},${account(1)},'CAT-DEMO-1',repeat('a',64),
      '{}'::jsonb,'{}'::jsonb,'MONTH',588.82,0,588.82,now()+interval '15 minutes');
  INSERT INTO quote_items (id,quote_id,line_key,component_key,role,offering_id,quantity)
    SELECT ${id(51)},${id(50)},'L1','BASE','BASE_PLAN',id,1
    FROM product_offerings WHERE offering_ref='POST-499';
  INSERT INTO quote_price_components (id,quote_item_id,charge_code,kind,net_amount,tax_amount,gross_amount,period)
    VALUES (${id(52)},${id(51)},'TEST','RECURRING',499.00,89.82,588.82,'MONTH');`;
sql(`BEGIN; ${quoteSource}
  INSERT INTO product_prices (product_id,charge_code,quote_price_component_id,kind,
    net_amount,tax_amount,gross_amount,period,tax_rate_bps)
    VALUES (${id(2)},'TEST',${id(52)},'RECURRING',499.00,89.82,588.82,'MONTH',1800);
  SET CONSTRAINTS ALL IMMEDIATE; ROLLBACK;`);
sql(`BEGIN; ${quoteSource}
  INSERT INTO product_prices (product_id,charge_code,quote_price_component_id,kind,
    net_amount,tax_amount,gross_amount,period,tax_rate_bps)
    VALUES (${id(2)},'TEST',${id(52)},'RECURRING',1.00,0,1.00,'MONTH',1800);
  COMMIT;`, /agreed price differs from source quote component/);
sql(`INSERT INTO product_characteristics VALUES (${id(2)},'DATA_GB','75')`);
sql(`UPDATE product_characteristics SET typed_value='76' WHERE product_id=${id(2)}`, /immutable/);
sql(`DELETE FROM product_inventory WHERE id=${id(1)}`, /cannot be deleted/);
sql(`INSERT INTO subscription_groups (id,customer_id,billing_account_id,group_offering_id,
  catalog_revision,shared_allowance_gb,status)
  SELECT ${id(20)},${customer(1)},${account(1)},id,'CAT-DEMO-1',150,'ACTIVE'
  FROM product_offerings WHERE offering_ref='FAMILY-899'`, /exact members and one primary/);
sql(`INSERT INTO subscription_groups (id,customer_id,billing_account_id,group_offering_id,
  catalog_revision,shared_allowance_gb,status)
  SELECT ${id(21)},${customer(1)},${account(1)},id,'CAT-DEMO-1',100,'PENDING'
  FROM product_offerings WHERE offering_ref='FAMILY-899'`, /offering or allowance mismatch/);
sql(`BEGIN;
  ${product(30, 'SUBSCRIPTION', 'MOB-POST')}
  ${product(31, 'BASE_PLAN', 'F899-P')}
  ${product(32, 'SUBSCRIPTION', 'MOB-POST')}
  ${product(33, 'BASE_PLAN', 'F899-M')}
  ${product(34, 'SUBSCRIPTION', 'MOB-POST')}
  ${product(35, 'BASE_PLAN', 'F899-M')}
  ${link(30, 31, 'BASE_PLAN')}
  ${link(32, 33, 'BASE_PLAN')}
  ${link(34, 35, 'BASE_PLAN')}
  INSERT INTO subscription_groups (id,customer_id,billing_account_id,group_offering_id,
    catalog_revision,shared_allowance_gb,status)
    SELECT ${id(40)},${customer(1)},${account(1)},id,'CAT-DEMO-1',150,'ACTIVE'
    FROM product_offerings WHERE offering_ref='FAMILY-899';
  INSERT INTO subscription_group_members (group_id,subscription_id,customer_id,billing_account_id,member_role)
    VALUES (${id(40)},${id(30)},${customer(1)},${account(1)},'PRIMARY'),
      (${id(40)},${id(32)},${customer(1)},${account(1)},'MEMBER'),
      (${id(40)},${id(34)},${customer(1)},${account(1)},'MEMBER');
  SET CONSTRAINTS ALL IMMEDIATE;
  ROLLBACK;`);
assert.equal(sql('SELECT count(*) FROM product_inventory'), '3');
assert.equal(sql('SELECT count(*) FROM subscription_groups'), '0');
assert.equal(sql('SELECT count(*) FROM quotes'), '0');
assert.equal(sql('SELECT count(*) FROM customers'), '50');
console.log('P3-M6 inventory schema and hierarchy invariants passed on verified disposable database.');
