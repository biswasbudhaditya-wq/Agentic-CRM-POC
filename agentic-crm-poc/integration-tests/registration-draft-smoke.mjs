import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const base = process.env.CRM_API_URL ?? "http://127.0.0.1:8080";
const tool = process.env.CRM_TOOL_TOKEN;
const trusted = process.env.CRM_TRUSTED_ACTION_TOKEN;
const db = process.env.CRM_TEST_DB;
assert.ok(tool && trusted && tool !== trusted, "Configure distinct service credentials.");
assert.match(db ?? "", /^agentic_crm_phase4_test_[a-z0-9_]+$/, "Use a seeded disposable Phase 4 database.");
const owner = "draft-smoke-" + randomUUID();
const address = { line1: " 12 Example Lane ", city: " Example City ", countryCode: "us", postalCode: "01234" };
const complete = { fullName: "Meera Rao", mobile: "+(202) 555-0184", identityRef: "demo-new001", address };

function sql(statement) {
  return execFileSync(process.env.CRM_TEST_PSQL ?? "psql",
    ["-X", "-w", "-h", "127.0.0.1", "-d", db, "-v", "ON_ERROR_STOP=1", "-qAtc", statement],
    { encoding: "utf8" }).trim();
}

async function call(path, { method = "GET", status = 200, body, raw, token = tool, session = owner } = {}) {
  const correlationId = randomUUID();
  const headers = { Authorization: "Bearer " + token, "X-CSR-Session": session, "X-Correlation-Id": correlationId };
  if (body !== undefined || raw !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    signal: AbortSignal.timeout(7000),
  }).catch((error) => { throw new Error(method + " " + path + " failed: " + error.message, { cause: error }); });
  const result = await response.json();
  assert.equal(response.status, status, method + " " + path + " returned " + (result.code ?? result.state));
  assert.equal(response.headers.get("x-correlation-id"), correlationId);
  if (status >= 400) assert.equal(result.correlationId, correlationId);
  return result;
}

const create = (attributes) => call("/api/customers/validate", { method: "POST", body: { attributes } });
const patch = (draft, attributes, status = 200, session = owner) =>
  call("/api/drafts/" + draft.draftId, { method: "PATCH", status, session,
    body: { version: draft.version, attributes } });
const review = (draft, candidateIds, status = 200, token = trusted, session = owner) =>
  call("/api/drafts/" + draft.draftId + "/duplicate-review", { method: "POST", status, token, session,
    body: { version: draft.version, decision: "DISTINCT_CUSTOMER", candidateIds } });
const ids = (draft) => draft.validation.matches.map((match) => match.customer.id);
const counts = "SELECT (SELECT count(*) FROM customers),(SELECT count(*) FROM customer_addresses),"
  + "(SELECT count(*) FROM billing_accounts),(SELECT count(*) FROM creation_transactions)";
const before = sql(counts);
assert.equal(before, "50|50|50|0");

const empty = await create({});
assert.equal(empty.state, "INCOMPLETE");
assert.equal(empty.version, 1);
assert.equal(empty.attributes.address, null);
assert.deepEqual(empty.validation.missingFields,
  ["fullName", "mobile", "identityRef", "address.line1", "address.city", "address.countryCode"]);
const partial = await create({ fullName: "  Meera    Rao  ", mobile: "invalid", email: "broken" });
assert.equal(partial.attributes.fullName, "Meera Rao");
assert.deepEqual(partial.validation.fieldErrors.map((error) => error.field), ["mobile", "email"]);
const ready = await patch(partial, { ...complete, email: null });
assert.equal(ready.version, 2);
assert.equal(ready.state, "READY");
assert.deepEqual(ready.validation.missingFields, []);
assert.equal(ready.attributes.mobile, "2025550184");
assert.equal(ready.attributes.identityRef, "DEMO-NEW001");
assert.equal(ready.attributes.address.countryCode, "US");
assert.equal(ready.attributes.address.postalCode, "01234");
assert.equal(ready.expiresAt, partial.expiresAt);
assert.deepEqual(await call("/api/drafts/" + ready.draftId), ready);
assert.equal((await patch(partial, { email: "stale@example.invalid" }, 409)).code, "STALE_DRAFT");
assert.equal((await call("/api/drafts/" + ready.draftId, { session: owner + "-other", status: 404 })).code, "DRAFT_NOT_FOUND");
assert.equal((await patch(ready, { email: null }, 404, owner + "-other")).code, "DRAFT_NOT_FOUND");
const replaced = await patch(ready, { address: { city: "New City", countryCode: "12" } });
assert.equal(replaced.state, "INCOMPLETE");
assert.equal(replaced.attributes.address.line1, null);
assert.deepEqual(replaced.validation.missingFields, ["address.line1"]);
assert.equal(replaced.validation.fieldErrors[0].code, "INVALID_COUNTRY_CODE");
assert.equal((await patch(replaced, { address: null })).attributes.address, null);

const hard = await create({ ...complete, identityRef: " demo-seed000001 " });
assert.equal(hard.state, "BLOCKED");
assert.equal(hard.validation.duplicateStatus, "HARD_DUPLICATE");
assert.equal(Object.hasOwn(hard.validation.matches[0].customer, "identityRef"), false);
assert.equal((await review(hard, ids(hard), 409)).code, "DUPLICATE_IDENTITY");
const possible = await create({ ...complete, fullName: "Priya Sen", mobile: "2025550102" });
assert.equal(possible.state, "BLOCKED");
assert.equal(possible.validation.duplicateStatus, "REVIEW_REQUIRED");
assert.equal(ids(possible).length, 3);
assert.equal((await review(possible, ids(possible), 403, tool)).code, "FORBIDDEN");
assert.equal((await review(possible, ids(possible), 404, trusted, owner + "-other")).code, "DRAFT_NOT_FOUND");
assert.equal((await review(possible, ids(possible).slice(0, 1), 409)).code, "DUPLICATE_REVIEW_REQUIRED");
const resolved = await review(possible, ids(possible));
assert.equal(resolved.state, "READY");
assert.equal(resolved.validation.duplicateStatus, "RESOLVED");
assert.deepEqual(await review(possible, ids(possible)), resolved);
assert.equal(sql("SELECT count(*) FROM audit_events WHERE operation = 'DUPLICATE_REVIEW' "
  + "AND outcome = 'DISTINCT_CUSTOMER' AND draft_id = '" + resolved.draftId + "'"), "1");

sql("UPDATE customers SET full_name = 'Priya Sen' WHERE customer_ref = 'CRM-000005'");
const refreshed = await call("/api/drafts/" + resolved.draftId);
assert.equal(refreshed.state, "BLOCKED");
assert.equal(refreshed.version, resolved.version + 1);
assert.equal(ids(refreshed).length, 4);
assert.equal((await review(resolved, ids(resolved), 409)).code, "STALE_DRAFT");
const reviewedAgain = await review(refreshed, ids(refreshed));
const edited = await patch(reviewedAgain, { email: "edited@example.invalid" });
assert.equal(edited.state, "BLOCKED");
assert.equal(edited.version, reviewedAgain.version + 1);
assert.equal(edited.validation.duplicateStatus, "REVIEW_REQUIRED");

sql("UPDATE registration_drafts SET expires_at = clock_timestamp() - interval '1 second' "
  + "WHERE id = '" + empty.draftId + "'");
assert.equal((await patch(empty, { fullName: "Expired Draft" }, 409)).code, "DRAFT_EXPIRED");
assert.equal((await call("/api/drafts/" + empty.draftId)).state, "EXPIRED");
const simultaneous = await create(complete);
const edits = await Promise.all([
  patch(simultaneous, { mobile: "2025550185" }, 200).then((value) => value.state)
    .catch((error) => { if (error.actual === 409) return "conflict"; throw error; }),
  patch(simultaneous, { mobile: "2025550186" }, 200).then((value) => value.state)
    .catch((error) => { if (error.actual === 409) return "conflict"; throw error; }),
]);
assert.deepEqual(edits.sort(), ["READY", "conflict"]);
for (const options of [{ raw: "{" }, { body: { attributes: { mobile: 123 } } },
  { body: { attributes: { unexpected: true } } }]) {
  assert.equal((await call("/api/customers/validate", { method: "POST", status: 400, ...options })).code,
    "INVALID_REQUEST");
}
assert.equal(sql(counts), before);
console.log("Draft smoke test passed: validation, ownership, expiry, concurrent edits, duplicate review, and unchanged customer/address/account/transaction counts.");
