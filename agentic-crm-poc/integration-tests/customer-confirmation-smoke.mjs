import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const base = process.env.CRM_API_URL ?? "http://127.0.0.1:8080";
const tool = process.env.CRM_TOOL_TOKEN;
const trusted = process.env.CRM_TRUSTED_ACTION_TOKEN;
const db = process.env.CRM_TEST_DB;
assert.ok(tool && trusted && tool !== trusted, "Configure distinct service credentials.");
assert.match(db ?? "", /^agentic_crm_phase5_test_[a-z0-9_]+$/, "Use a seeded disposable Phase 5 database.");
const owner = "confirmation-smoke-" + randomUUID();

function sql(statement) {
  return execFileSync(process.env.CRM_TEST_PSQL ?? "psql",
    ["-X", "-w", "-h", "127.0.0.1", "-d", db, "-v", "ON_ERROR_STOP=1", "-qAtc", statement],
    { encoding: "utf8" }).trim();
}

async function request(path, options = {}) {
  const { method = "GET", body, token = tool, session = owner, key, discard = false } = options;
  const trace = randomUUID();
  const headers = { Authorization: "Bearer " + token, "X-CSR-Session": session, "X-Correlation-Id": trace };
  if (key) headers["Idempotency-Key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.headers.get("x-correlation-id"), trace);
  let data;
  if (discard && response.status === 201) {
    await response.body.cancel();
  } else {
    data = await response.json();
    if (response.status >= 400) assert.equal(data.correlationId, trace);
  }
  return { status: response.status, data, location: response.headers.get("location"), trace };
}

function expect(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.data));
  if (code) assert.equal(response.data.code, code);
  return response.data;
}

async function draft(index, changes = {}, session = owner) {
  return expect(await request("/api/customers/validate", {
    method: "POST", session, body: { attributes: {
      fullName: "Confirmation Fixture " + index, mobile: "20255501" + String(index).padStart(2, "0"),
      identityRef: "DEMO-CONFIRM" + index,
      address: { line1: index + " Example Lane", city: "Example City", countryCode: "US" }, ...changes,
    } },
  }), 200);
}

function attempt(draft) {
  return { key: randomUUID(), body: { draftId: draft.draftId, version: draft.version, transactionId: randomUUID() } };
}

function confirm(attempt, overrides = {}) {
  return request("/api/customers", { method: "POST", token: trusted, ...attempt, ...overrides });
}

async function lookup(id, status = 200, session = owner) {
  return expect(await request("/api/transactions/" + id, { session }), status,
    status === 404 ? "TRANSACTION_NOT_FOUND" : undefined);
}

const countSql = "SELECT (SELECT count(*) FROM customers), (SELECT count(*) FROM customer_addresses), "
  + "(SELECT count(*) FROM billing_accounts), (SELECT count(*) FROM creation_transactions), "
  + "(SELECT count(*) FROM audit_events WHERE operation = 'CUSTOMER_CREATE' AND outcome = 'SUCCEEDED')";
assert.equal(sql(countSql), "50|50|50|0|0");

const primary = await draft(70);
assert.equal(primary.state, "READY");
const first = attempt(primary);
await lookup(first.body.transactionId, 404);
expect(await confirm(first, { token: tool }), 403, "FORBIDDEN");
expect(await confirm(first, { session: owner + "-other" }), 404, "DRAFT_NOT_FOUND");
expect(await confirm(first, { key: null }), 400, "INVALID_REQUEST");
expect(await confirm(first, { body: { ...first.body, fullName: "Unreviewed value" } }), 400, "INVALID_REQUEST");

const committed = await confirm(first, { discard: true });
assert.equal(committed.status, 201);
const original = await lookup(first.body.transactionId);
assert.equal(committed.location, "/api/customers/" + original.customerId);
assert.equal(original.draftId, primary.draftId);
assert.equal(original.draftVersion, primary.version);
assert.equal(original.status, "SUCCEEDED");
assert.match(original.customerRef, /^CRM-[A-Z0-9]+$/);
assert.match(original.billingAccountRef, /^BA-[A-Z0-9]+$/);
assert.deepEqual(expect(await confirm(first), 201), original);
await lookup(first.body.transactionId, 404, owner + "-other");
assert.equal(expect(await request("/api/drafts/" + primary.draftId), 200).state, "COMMITTED");
const detail = expect(await request(committed.location), 200);
assert.equal(detail.fullName, "Confirmation Fixture 70");
assert.equal(detail.address.line1, "70 Example Lane");
assert.equal(detail.defaultBillingAccount.id, original.billingAccountId);
assert.equal(sql("SELECT count(*) FROM audit_events WHERE operation = 'CUSTOMER_CREATE' AND outcome = 'SUCCEEDED' "
  + "AND transaction_id = '" + original.transactionId + "' AND correlation_id = '" + committed.trace + "'"), "1");
assert.equal(sql(countSql), "51|51|51|1|1");

const incomplete = await draft(71, { address: null });
expect(await confirm(attempt(incomplete)), 409, "DRAFT_NOT_READY");
const expired = await draft(72);
sql("UPDATE registration_drafts SET expires_at = clock_timestamp() - interval '1 second' WHERE id = '" + expired.draftId + "'");
expect(await confirm(attempt(expired)), 409, "DRAFT_EXPIRED");
const stale = await draft(73);
expect(await request("/api/drafts/" + stale.draftId, { method: "PATCH",
  body: { version: stale.version, attributes: { email: "updated@example.invalid" } } }), 200);
expect(await confirm(attempt(stale)), 409, "STALE_DRAFT");
expect(await confirm(attempt(await draft(74, { identityRef: "DEMO-SEED000001" }))), 409, "DUPLICATE_IDENTITY");
expect(await confirm(attempt(await draft(75, { fullName: "Rahul Das" }))), 409, "DUPLICATE_REVIEW_REQUIRED");
const reviewed = await draft(65, { fullName: "Rahul Das" });
const reviewedPath = "/api/drafts/" + reviewed.draftId + "/duplicate-review";
const reviewBody = (draft) => ({ version: draft.version, decision: "DISTINCT_CUSTOMER",
  candidateIds: draft.validation.matches.map((match) => match.customer.id) });
const accepted = expect(await request(reviewedPath, { method: "POST", token: trusted, body: reviewBody(reviewed) }), 200);
assert.equal(accepted.state, "READY");
sql("UPDATE customers SET full_name = 'Rahul Das' WHERE customer_ref = 'CRM-000006'");
expect(await confirm(attempt(accepted)), 409, "DUPLICATE_REVIEW_REQUIRED");
const refreshed = expect(await request("/api/drafts/" + reviewed.draftId), 200);
assert.equal(refreshed.validation.matches.length, 2);
const renewed = expect(await request(reviewedPath, { method: "POST", token: trusted, body: reviewBody(refreshed) }), 200);
assert.equal(renewed.state, "READY");
expect(await confirm(attempt(renewed)), 201);

const other = attempt(await draft(76));
expect(await confirm(other, { key: first.key }), 409, "IDEMPOTENCY_CONFLICT");
expect(await confirm(other, { body: { ...other.body, transactionId: first.body.transactionId } }),
  409, "TRANSACTION_ID_CONFLICT");
expect(await confirm(attempt(primary)), 409, "DRAFT_ALREADY_COMMITTED");

const sharedAttempt = attempt(await draft(77));
const replays = await Promise.all([confirm(sharedAttempt), confirm(sharedAttempt)]);
assert.deepEqual(replays.map((response) => response.status), [201, 201]);
assert.deepEqual(replays[0].data, replays[1].data);

const sharedDraft = await draft(78);
const differentKeys = await Promise.all([confirm(attempt(sharedDraft)), confirm(attempt(sharedDraft))]);
assert.deepEqual(differentKeys.map((response) => response.status).sort(), [201, 409]);
expect(differentKeys.find((response) => response.status === 409), 409, "DRAFT_ALREADY_COMMITTED");

const sameIdentity = [await draft(79), await draft(80, { identityRef: "DEMO-CONFIRM79" })];
const duplicates = await Promise.all(sameIdentity.map((candidate) => confirm(attempt(candidate))));
assert.deepEqual(duplicates.map((response) => response.status).sort(), [201, 409]);
expect(duplicates.find((response) => response.status === 409), 409, "DUPLICATE_IDENTITY");

const sameName = [await draft(83), await draft(84, { fullName: "Confirmation Fixture 83" })];
const possibleDuplicates = await Promise.all(sameName.map((candidate) => confirm(attempt(candidate))));
assert.deepEqual(possibleDuplicates.map((response) => response.status).sort(), [201, 409]);
expect(possibleDuplicates.find((response) => response.status === 409), 409, "DUPLICATE_REVIEW_REQUIRED");

const sameKey = [attempt(await draft(85)), attempt(await draft(86))];
const keyRaces = await Promise.all(sameKey.map((candidate) => confirm(candidate, { key: sameKey[0].key })));
assert.deepEqual(keyRaces.map((response) => response.status).sort(), [201, 409]);
expect(keyRaces.find((response) => response.status === 409), 409, "IDEMPOTENCY_CONFLICT");

for (const { index, table, condition } of [
  { index: 81, table: "billing_accounts", condition: "account_ref !~ '^BA-[0-9]{6,}$'" },
  { index: 82, table: "audit_events", condition: "operation <> 'CUSTOMER_CREATE'" },
]) {
  const pending = await draft(index);
  const retry = attempt(pending);
  const before = sql(countSql);
  sql("ALTER TABLE " + table + " ADD CONSTRAINT smoke_forced_failure CHECK (" + condition + ") NOT VALID");
  try {
    expect(await confirm(retry), 500, "INTERNAL_ERROR");
    assert.equal(sql(countSql), before);
    assert.equal(expect(await request("/api/drafts/" + pending.draftId), 200).state, "READY");
    await lookup(retry.body.transactionId, 404);
  } finally {
    sql("ALTER TABLE " + table + " DROP CONSTRAINT smoke_forced_failure");
  }
  expect(await confirm(retry), 201);
}
assert.equal(sql(countSql), "59|59|59|9|9");
console.log("Confirmation smoke test passed: recovery, authorization, draft validation, concurrent retries and conflicts, and atomic rollback.");

// Explicit draft discard is an owned/versioned trusted action, never a customer deletion.
const beforeDiscard = sql(countSql);
const abandoned = await draft(94);
const discardDraft = (value, overrides={}) => request('/api/drafts/' + value.draftId + '/discard', {
  method:'POST', token:trusted, body:{version:value.version}, ...overrides });
expect(await discardDraft(abandoned,{token:tool}),403,'FORBIDDEN');
expect(await discardDraft(abandoned,{session:owner+'-foreign'}),404,'DRAFT_NOT_FOUND');
expect(await discardDraft(abandoned,{body:{version:abandoned.version+1}}),409,'STALE_DRAFT');
expect(await discardDraft(primary),409,'DRAFT_ALREADY_COMMITTED');
const cancelled = expect(await discardDraft(abandoned),200);
assert.equal(cancelled.state,'CANCELLED');assert.equal(cancelled.version,abandoned.version+1);
assert.deepEqual(expect(await discardDraft(abandoned),200),cancelled);
assert.equal(sql(`SELECT count(*) FROM audit_events WHERE operation='DRAFT_DISCARD' AND draft_id='${abandoned.draftId}'`),'1');
assert.equal(expect(await request('/api/drafts/'+abandoned.draftId),200).state,'CANCELLED');
expect(await request('/api/drafts/'+abandoned.draftId,{method:'PATCH',body:{version:cancelled.version,attributes:{fullName:'Must not reopen'}}}),409,'DRAFT_CANCELLED');
expect(await confirm(attempt(cancelled)),409,'DRAFT_CANCELLED');
assert.equal(sql(countSql),beforeDiscard);
const interrupted = await draft(95);
sql("ALTER TABLE audit_events ADD CONSTRAINT discard_fault CHECK(operation <> 'DRAFT_DISCARD') NOT VALID");
try {
  expect(await discardDraft(interrupted),500,'INTERNAL_ERROR');
  assert.equal(expect(await request('/api/drafts/'+interrupted.draftId),200).state,'READY');
} finally { sql('ALTER TABLE audit_events DROP CONSTRAINT discard_fault'); }
expect(await discardDraft(interrupted),200);
const competing = await draft(96);
const race = await Promise.all([confirm(attempt(competing)),discardDraft(competing)]);
const finalDraft = expect(await request('/api/drafts/'+competing.draftId),200);
if (race[0].status===201) {expect(race[1],409,'DRAFT_ALREADY_COMMITTED');assert.equal(finalDraft.state,'COMMITTED');}
else {expect(race[0],409,'DRAFT_CANCELLED');expect(race[1],200);assert.equal(finalDraft.state,'CANCELLED');}
console.log('Registration discard: trusted ownership/version, replay, no reopen/confirmation, audit rollback and confirm/discard race passed.');
