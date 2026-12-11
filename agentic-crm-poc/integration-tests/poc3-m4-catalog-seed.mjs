import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const expected = JSON.parse(readFileSync(new URL('./poc3-m4-catalog-expected.json', import.meta.url)));

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_seed(?:_upgrade)?_test_[a-z0-9_]+$/);
const psql = process.env.CRM_TEST_PSQL ?? 'psql';
const args = ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1'];
function query(statement) {
  const result = spawnSync(psql, [...args, '-qAtc', statement], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function json(statement) { return JSON.parse(query(statement)); }
function sorted(values) { return [...values].sort(); }

assert.equal(query('SELECT current_database()'), db);
assert.equal(query(`SELECT (SELECT count(*) FROM product_specifications),
  (SELECT count(*) FROM product_offerings), (SELECT count(*) FROM product_offering_prices),
  (SELECT count(*) FROM product_eligibility_rules), (SELECT count(*) FROM product_compatibility_rules),
  (SELECT count(*) FROM catalog_revision_offerings WHERE catalog_revision='CAT-DEMO-1')`),
  '8|21|24|9|25|21');
console.log('CAT-DEMO-1 fixture loaded and second seed produced no duplicates.');

const specs = query(`SELECT string_agg(spec_ref || '|' || revision || '|' || role || '|' || valid_from
  || '|' || coalesce(valid_to::text,''), E'\n' ORDER BY spec_ref,revision) FROM product_specifications`).split('\n');
assert.deepEqual(specs, sorted(expected.specifications));

const offers = json(`SELECT jsonb_object_agg(o.offering_ref,
  jsonb_build_array(s.role,o.connection_type,o.lifecycle,o.valid_from::text,o.valid_to::text,o.characteristics))
  FROM catalog_revision_offerings m JOIN product_offerings o ON o.id=m.offering_id
  JOIN product_specifications s ON s.id=o.specification_id WHERE m.catalog_revision='CAT-DEMO-1'`);
assert.deepEqual(offers, expected.offerings);

const priceRows = json(`SELECT jsonb_agg(jsonb_build_array(o.offering_ref,p.charge_code,
  p.applicable_connection_type,p.kind,to_char(p.amount,'FM999999999990.00'),p.period,
  p.tax_rate_bps,p.valid_from::text,p.valid_to::text) ORDER BY o.offering_ref,p.charge_code,p.applicable_connection_type)
  FROM product_offering_prices p JOIN product_offerings o ON o.id=p.offering_id
  JOIN catalog_revision_offerings m ON m.offering_id=o.id WHERE m.catalog_revision='CAT-DEMO-1'`);
const prices = {};
for (const [ref, code, type, kind, amount, period, tax, from, to] of priceRows) {
  (prices[ref] ??= []).push([code, type, kind, amount, period ?? ''].join('|'));
  assert.equal(tax, 1800);
  assert.equal(from, expected.offerings[ref][3]);
  assert.equal(to, expected.offerings[ref][4]);
}
for (const list of Object.values(prices)) list.sort();
const expectedPrices = Object.fromEntries(Object.entries(expected.prices).map(([ref, list]) => [ref, sorted(list)]));
assert.deepEqual(prices, expectedPrices);
assert.equal(Object.hasOwn(prices, 'FAMILY-899'), false);
assert.equal(Object.hasOwn(prices, 'FAMILY-1199'), false);

const ruleRows = json(`SELECT jsonb_agg(jsonb_build_array(o.offering_ref,r.rule_code,r.parameters,r.rule_version)
  ORDER BY o.offering_ref,r.rule_code) FROM product_eligibility_rules r
  JOIN product_offerings o ON o.id=r.offering_id
  JOIN catalog_revision_offerings m ON m.offering_id=o.id WHERE m.catalog_revision='CAT-DEMO-1'`);
const rules = {};
for (const [ref, code, params, version] of ruleRows) {
  (rules[ref] ??= []).push(code + '|' + JSON.stringify(params));
  assert.equal(version, 1);
}
assert.deepEqual(rules, expected.eligibility);

const pairRows = json(`SELECT jsonb_agg(jsonb_build_array(b.offering_ref,a.offering_ref,c.max_quantity,c.rule_version)
  ORDER BY b.offering_ref,a.offering_ref) FROM product_compatibility_rules c
  JOIN product_offerings b ON b.id=c.base_offering_id JOIN product_offerings a ON a.id=c.addon_offering_id`);
const pairs = {};
for (const [base, addon, max, version] of pairRows) {
  (pairs[base] ??= []).push(addon);
  assert.equal(max, 1);
  assert.equal(version, 1);
}
for (const list of Object.values(pairs)) list.sort();
const expectedPairs = Object.fromEntries(Object.entries(expected.compatibility).map(([ref, list]) => [ref, sorted(list)]));
assert.deepEqual(pairs, expectedPairs);

const revision = query(`SELECT revision || '|' || manifest_digest || '|' || (published_at IS NOT NULL)
  FROM catalog_revisions WHERE revision='CAT-DEMO-1'`);
assert.equal(revision, `${expected.revision}|${expected.manifestDigest}|true`);
assert.equal(query(`SELECT count(*) FROM product_offerings WHERE offering_ref='POST-OLD'
  AND lifecycle='ACTIVE' AND valid_from<=DATE '2026-12-10'
  AND (valid_to IS NULL OR valid_to>DATE '2026-12-10')`), '0');
assert.equal(query(`SELECT count(*) FROM product_offerings WHERE offering_ref='POST-OLD'
  AND valid_from<=DATE '2026-11-15' AND valid_to>DATE '2026-11-15'`), '1');
assert.equal(query(`SELECT count(*) FROM product_compatibility_rules c
  JOIN product_offerings b ON b.id=c.base_offering_id JOIN product_offerings a ON a.id=c.addon_offering_id
  WHERE b.offering_ref='POST-799' AND a.offering_ref='ROAM-A'`), '0');
assert.equal(query(`SELECT count(*) FROM product_compatibility_rules c
  JOIN product_offerings b ON b.id=c.base_offering_id WHERE b.offering_ref LIKE 'F%'`), '0');
console.log('CAT-DEMO-1 independently expected refs, benefits, prices, dates, rules and compatibility passed.');

const immutable = spawnSync(psql, [...args, '-qAtc', `UPDATE product_offering_prices SET amount=400
  WHERE offering_id=(SELECT id FROM product_offerings WHERE offering_ref='POST-399')`], { encoding: 'utf8' });
assert.notEqual(immutable.status, 0);
assert.match(immutable.stderr, /published catalog definition is immutable/);

// Simulate privileged out-of-band tampering in this disposable database only.
query(`BEGIN; ALTER TABLE product_offering_prices DISABLE TRIGGER USER;
  UPDATE product_offering_prices SET amount=400 WHERE offering_id=(
    SELECT id FROM product_offerings WHERE offering_ref='POST-399');
  ALTER TABLE product_offering_prices ENABLE TRIGGER USER; COMMIT`);
const drift = spawnSync(psql, [...args, '-1', '-q', '-f', 'database/seed/seed_poc3_catalog.sql'],
  { encoding: 'utf8' });
assert.notEqual(drift.status, 0);
assert.match(drift.stderr, /CAT-DEMO-1 fixture drift detected/);
console.log('Published-row update and privileged price drift were rejected.');
