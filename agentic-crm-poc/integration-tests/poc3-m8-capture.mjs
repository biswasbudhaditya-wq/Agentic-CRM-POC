import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const db = process.env.CRM_TEST_DB;
assert.match(db ?? '', /^agentic_crm_poc3_m8_(?:capture|upgrade)_test_[a-z0-9_]+$/);
const root = process.env.CRM_API_URL;
const customer = 'a0000000-0000-4000-8000-000000000001';
const account = 'a0000000-0000-4000-8002-000000000001';
const owner = 'm8-capture-owner';
function sql(statement, success = true) {
  const run = spawnSync(process.env.CRM_TEST_PSQL ?? 'psql',
    ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' });
  assert.equal(run.status === 0, success, run.stderr);
  return run.stdout.trim();
}
async function call(path, status, body, key, token = process.env.CRM_TRUSTED_ACTION_TOKEN, session = owner) {
  const trace = randomUUID();
  const response = await fetch(root + path, { method: body ? 'POST' : 'GET', headers: {
    Authorization: 'Bearer ' + token, 'X-CSR-Session': session, 'X-Correlation-Id': trace,
    ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(result));
  assert.equal(response.headers.get('x-correlation-id'), trace);
  return result;
}
const offering = async (ref) => (await call('/api/catalog/offerings?offeringRef=' + ref + '&lifecycle=ALL',
  200, undefined, undefined, process.env.CRM_TOOL_TOKEN)).items[0];
assert.equal(sql(`SELECT has_table_privilege('agentic_crm_app','product_orders','INSERT'),
  has_table_privilege('agentic_crm_app','fulfillment_tasks','UPDATE'),
  has_table_privilege('agentic_crm_app','product_inventory','INSERT')`), 't|f|f');
const parent = await offering('MOB-POST');
const base = await offering('POST-499');
const configuration = { lines: [{ lineKey: 'L1', parentOfferingId: parent.id,
  baseOfferingId: base.id, addons: [] }], familyGroupRef: null,
sharedDataAccepted: null, guaranteedLineQuotaRequired: null };
const quoteBody = { customerId: customer, accountId: account, catalogRevision: 'CAT-DEMO-1', configuration };
const createQuote = (extra = {}) => call('/api/quotes', 201, { ...quoteBody, ...extra });
const quote = await createQuote();
assert.equal(quote.price.recurringTotal, '588.82');
const key = randomUUID();
const transactionId = randomUUID();
const request = { quoteId: quote.id, quoteVersion: quote.version, transactionId };
assert.equal((await call('/api/product-orders/confirm', 403, request, key,
  process.env.CRM_TOOL_TOKEN)).code, 'FORBIDDEN');
const [first, concurrent] = await Promise.all([
  call('/api/product-orders/confirm', 201, request, key),
  call('/api/product-orders/confirm', 201, request, key),
]);
assert.deepEqual(concurrent, first);
assert.match(first.orderRef, /^ORD-[0-9]{6,}$/);
assert.equal(first.status, 'ACKNOWLEDGED');
assert.equal(sql(`SELECT status || '|' || version FROM quotes WHERE id='${quote.id}'`), 'CONSUMED|2');
assert.equal(sql('SELECT count(*) FROM product_orders'), '1');
assert.equal(sql('SELECT count(*) FROM product_order_items'), '2');
assert.equal(sql('SELECT count(*) FROM fulfillment_tasks'), '6');
assert.equal(sql('SELECT count(*) FROM fulfillment_task_dependencies'), '6');
assert.equal(sql(`SELECT graph_sealed FROM product_orders WHERE id='${first.orderId}'`), 't');
assert.equal(sql("SELECT count(*) FROM fulfillment_tasks WHERE state<>'PENDING'"), '0');
assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');
assert.equal(sql('SELECT count(*) FROM order_submission_transactions'), '1');
assert.equal(sql("SELECT count(*) FROM audit_events WHERE operation='ORDER_SUBMIT' AND outcome='SUCCEEDED'"), '1');
const original = await call('/api/order-transactions/' + transactionId, 200,
  undefined, undefined, process.env.CRM_TOOL_TOKEN);
assert.deepEqual(original, first);
assert.equal((await call('/api/order-transactions/' + transactionId, 404,
  undefined, undefined, process.env.CRM_TOOL_TOKEN, 'foreign-session')).code,
  'ORDER_TRANSACTION_NOT_FOUND');
const current = await call('/api/product-orders/' + first.orderId, 200,
  undefined, undefined, process.env.CRM_TOOL_TOKEN);
assert.equal(current.orderRef, first.orderRef);
assert.equal(current.status, 'ACKNOWLEDGED');
assert.equal(current.tasks.length, 6);
assert.equal(current.items.length, 2);
assert.equal((await call('/api/product-orders/' + first.orderId, 404,
  undefined, undefined, process.env.CRM_TOOL_TOKEN, 'foreign-session')).code, 'RESOURCE_NOT_FOUND');
const page = await call(`/api/customers/${customer}/accounts/${account}/orders?limit=1`, 200,
  undefined, undefined, process.env.CRM_TOOL_TOKEN);
assert.equal(page.items[0].id, first.orderId);
assert.equal((await call(`/api/customers/${customer}/orders/${first.orderId}`, 200,
  undefined, undefined, process.env.CRM_TOOL_TOKEN)).id, first.orderId);
assert.equal((await call(`/api/customers/${randomUUID()}/orders/${first.orderId}`, 404,
  undefined, undefined, process.env.CRM_TOOL_TOKEN)).code, 'RESOURCE_NOT_FOUND');
assert.equal((await call('/api/product-orders/confirm', 409, { ...request, quoteVersion: 2 }, key)).code,
  'IDEMPOTENCY_CONFLICT');
assert.equal((await call('/api/product-orders/confirm', 409, request, randomUUID())).code,
  'TRANSACTION_ID_CONFLICT');
assert.equal((await call('/api/product-orders/confirm', 404,
  { ...request, transactionId: randomUUID() }, randomUUID(), process.env.CRM_TRUSTED_ACTION_TOKEN,
  'foreign-session')).code, 'RESOURCE_NOT_FOUND');
assert.equal((await call('/api/product-orders/confirm', 409,
  { ...request, transactionId: randomUUID() }, randomUUID())).code, 'STALE_QUOTE');
const expiredQuote = await createQuote();
sql(`UPDATE quotes SET status='EXPIRED',version=version+1 WHERE id='${expiredQuote.id}'`);
assert.equal((await call('/api/product-orders/confirm', 409,
  { quoteId: expiredQuote.id, quoteVersion: 1, transactionId: randomUUID() }, randomUUID())).code,
  'STALE_QUOTE');

// The accepted task graph is sealed against late insertions.
sql(`INSERT INTO fulfillment_tasks (id,order_id,line_key,task_key,task_type)
  VALUES ('${randomUUID()}','${first.orderId}',null,'LATE','VALIDATE')`, false);

const needsBound = await createQuote({ needsVersion: 1 });
assert.equal((await call('/api/product-orders/confirm', 409,
  { quoteId: needsBound.id, quoteVersion: 1, transactionId: randomUUID() }, randomUUID())).code,
  'QUOTE_REVIEW_REQUIRED');
assert.equal(sql(`SELECT status FROM quotes WHERE id='${needsBound.id}'`), 'OPEN');
// A newly built graph must also reject cycles before it can be sealed.
const fixtureOrder = randomUUID();
const taskA = randomUUID();
const taskB = randomUUID();
sql(`BEGIN;
  INSERT INTO product_orders (id,quote_id,customer_id,billing_account_id,owner_ref,catalog_revision,configuration_digest)
    SELECT '${fixtureOrder}',id,customer_id,account_id,owner_ref,catalog_revision,configuration_digest
    FROM quotes WHERE id='${needsBound.id}';
  INSERT INTO fulfillment_tasks (id,order_id,task_key,task_type)
    VALUES ('${taskA}','${fixtureOrder}','VALIDATE','VALIDATE'),
           ('${taskB}','${fixtureOrder}','ACTIVATE','ACTIVATE');
  INSERT INTO fulfillment_task_dependencies (order_id,task_id,prerequisite_id)
    VALUES ('${fixtureOrder}','${taskA}','${taskB}'),
           ('${fixtureOrder}','${taskB}','${taskA}');
  SET CONSTRAINTS ALL IMMEDIATE;
  COMMIT;`, false);
assert.equal(sql('SELECT count(*) FROM product_orders'), '1');
sql(`INSERT INTO quote_order_authorizations (quote_id,owner_ref,needs_version)
  VALUES ('${needsBound.id}','${owner}',1)`);
const reviewed = await call('/api/product-orders/confirm', 201,
  { quoteId: needsBound.id, quoteVersion: 1, transactionId: randomUUID() }, randomUUID());
assert.equal(reviewed.status, 'ACKNOWLEDGED');
const revokedQuote = await createQuote({ needsVersion: 1 });
sql(`INSERT INTO quote_order_authorizations (quote_id,owner_ref,needs_version)
  VALUES ('${revokedQuote.id}','${owner}',1);
  UPDATE quote_order_authorizations SET status='REVOKED',revoked_at=CURRENT_TIMESTAMP
  WHERE quote_id='${revokedQuote.id}'`);
assert.equal((await call('/api/product-orders/confirm', 409,
  { quoteId: revokedQuote.id, quoteVersion: 1, transactionId: randomUUID() }, randomUUID())).code,
  'QUOTE_REVIEW_REQUIRED');
const mismatchedOrder = randomUUID();
sql(`BEGIN;
  INSERT INTO product_orders (id,quote_id,customer_id,billing_account_id,owner_ref,catalog_revision,configuration_digest)
    SELECT '${mismatchedOrder}',id,customer_id,account_id,owner_ref,catalog_revision,configuration_digest
    FROM quotes WHERE id='${revokedQuote.id}';
  INSERT INTO product_order_items (id,order_id,quote_id,quote_item_id,line_key,component_key,role,offering_id,quantity)
    SELECT gen_random_uuid(),'${mismatchedOrder}',quote_id,id,line_key,component_key,role,offering_id,quantity
    FROM quote_items WHERE quote_id='${needsBound.id}' LIMIT 1;
  COMMIT;`, false);
assert.equal(sql(`SELECT count(*) FROM product_orders WHERE id='${mismatchedOrder}'`), '0');
const familyNeeds = { version: 1, connectionType: 'POSTPAID',
  budget: { amount: '1100.00', basis: 'RECURRING', hard: true },
  allowSharedData: true, guaranteedLineQuotaRequired: false,
  lines: [70, 30, 20].map((data, index) => ({ lineKey: `L${index + 1}`,
    dataGb: { value: data, hard: true }, voice: { value: 'DOMESTIC_UNLIMITED', hard: true } })) };
const familyMatch = await call('/api/catalog/match', 200, { customerId: customer, accountId: account,
  catalogRevision: 'CAT-DEMO-1', needs: familyNeeds }, undefined, process.env.CRM_TOOL_TOKEN);
assert.equal(familyMatch.candidates[0].label, 'FAMILY-899');
const familyQuote = await createQuote({ configuration: familyMatch.candidates[0].configuration });
assert.equal((await call('/api/product-orders/confirm', 409,
  { quoteId: familyQuote.id, quoteVersion: 2, transactionId: randomUUID() }, randomUUID())).code,
  'STALE_QUOTE');
const familyOrder = await call('/api/product-orders/confirm', 201,
  { quoteId: familyQuote.id, quoteVersion: 1, transactionId: randomUUID() }, randomUUID());
assert.equal(sql(`SELECT count(*) FROM fulfillment_tasks WHERE order_id='${familyOrder.orderId}'`), '14');
assert.equal(sql(`SELECT count(*) FROM fulfillment_task_dependencies WHERE order_id='${familyOrder.orderId}'`), '18');
assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');

// An injected history failure rolls back the order, tasks, quote transition and transaction.
const rollbackQuote = await createQuote();
sql(`CREATE FUNCTION m8_reject_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  RAISE EXCEPTION 'synthetic history failure'; END; $$;
  CREATE TRIGGER m8_reject_history BEFORE INSERT ON order_status_history
  FOR EACH ROW EXECUTE FUNCTION m8_reject_history();`);
const rollbackKey = randomUUID();
const rollbackRequest = { quoteId: rollbackQuote.id, quoteVersion: 1, transactionId: randomUUID() };
assert.equal((await call('/api/product-orders/confirm', 500, rollbackRequest, rollbackKey)).code, 'INTERNAL_ERROR');
assert.equal(sql('SELECT count(*) FROM product_orders'), '3');
assert.equal(sql(`SELECT status FROM quotes WHERE id='${rollbackQuote.id}'`), 'OPEN');
sql('DROP TRIGGER m8_reject_history ON order_status_history; DROP FUNCTION m8_reject_history()');
const recovered = await call('/api/product-orders/confirm', 201, rollbackRequest, rollbackKey);
assert.equal(recovered.status, 'ACKNOWLEDGED');
assert.equal(sql('SELECT count(*) FROM product_orders'), '4');
assert.equal(sql('SELECT count(*) FROM product_inventory'), '0');
console.log('P3-M8 V007, trusted atomic capture, concurrent replay, scope, DAG, fail-closed needs quote and rollback passed.');
