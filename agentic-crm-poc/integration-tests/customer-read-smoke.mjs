import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const baseUrl = process.env.CRM_API_URL ?? "http://127.0.0.1:8080";
const token = process.env.CRM_TOOL_TOKEN;
assert.ok(token, "Set CRM_TOOL_TOKEN to the same credential as the backend.");
const session = "integration-" + randomUUID();
const correlationId = randomUUID();

async function get(path, status, options = {}) {
  const headers = { "X-Correlation-Id": correlationId };
  if (options.token !== null) {
    headers.Authorization = "Bearer " + (options.token ?? token);
  }
  if (options.session !== null) {
    headers["X-CSR-Session"] = session;
  }
  const response = await fetch(baseUrl + path, { headers, signal: AbortSignal.timeout(6000) });
  assert.equal(response.status, status, path);
  assert.equal(response.headers.get("x-correlation-id"), correlationId, path);
  const body = await response.json();
  if (status >= 400) {
    assert.equal(body.correlationId, correlationId, path);
  }
  return body;
}

async function search(criteria) {
  return get("/api/customers?" + new URLSearchParams(criteria), 200);
}

assert.deepEqual(await get("/api/health", 200, { token: null, session: null }), { status: "UP" });
assert.equal((await get("/api/customers?name=Rahul", 401, { token: null })).code, "INVALID_CREDENTIALS");
assert.equal((await get("/api/customers?name=Rahul", 401, { token: token + "x" })).code, "INVALID_CREDENTIALS");
assert.equal((await get("/api/customers?name=Rahul", 401, { session: null })).code, "SESSION_REQUIRED");

const one = await search({ name: "  rAhUl   Da  " });
assert.equal(one.hasMore, false);
assert.equal(one.items.length, 1);
const customer = one.items[0];
assert.deepEqual(Object.keys(customer).sort(), ["customerRef", "fullName", "id", "mobileMasked"]);
assert.equal(customer.fullName, "Rahul Das");
assert.equal(customer.customerRef, "CRM-000001");
assert.equal(customer.mobileMasked, "******0101");
assert.deepEqual(await search({ customerRef: " crm-000001 " }), one);
assert.deepEqual(await search({ name: "Rahul", mobile: "2025550102" }), { items: [], hasMore: false });
assert.deepEqual(await search({ name: "%_" }), { items: [], hasMore: false });
assert.deepEqual(await search({ name: "Missing Fictional Customer" }), { items: [], hasMore: false });

const byName = await search({ name: "Priya Sen" });
assert.deepEqual(byName.items.map((item) => item.customerRef), ["CRM-000002", "CRM-000004"]);
const byMobile = await search({ mobile: "2025550102" });
assert.deepEqual(byMobile.items.map((item) => item.customerRef), ["CRM-000003", "CRM-000002"]);
// Owner-approved SNAG-001 search contract; registration normalization remains separate.
for (const mobile of ["+(202) 555-0102", "202555010", "20255501022", "２０２５５５０１０２"]) {
  const rejected = await get("/api/customers?" + new URLSearchParams({ mobile }), 422);
  assert.equal(rejected.fieldErrors[0].code, "INVALID_MOBILE");
}
const capped = await search({ name: "a" });
assert.equal(capped.items.length, 10);
assert.equal(capped.hasMore, true);
assert.deepEqual(await search({ name: "a" }), capped);

const detail = await get("/api/customers/" + customer.id, 200);
assert.equal(detail.id, customer.id);
assert.equal(detail.mobileMasked, customer.mobileMasked);
assert.equal(detail.status, "ACTIVE");
assert.equal(detail.email, "customer1@example.invalid");
assert.deepEqual(detail.address, {
  line1: "1 Demo Lane", line2: null, city: "Example City", region: null, postalCode: null, countryCode: "US",
});
assert.equal(detail.defaultBillingAccount.accountRef, "BA-000001");
assert.equal(detail.defaultBillingAccount.status, "ACTIVE");
assert.equal(Object.hasOwn(detail, "identityRef"), false);
assert.equal(Object.hasOwn(detail, "mobile"), false);

assert.equal((await get("/api/customers/" + randomUUID(), 404)).code, "CUSTOMER_NOT_FOUND");
assert.equal((await get("/api/customers/not-a-uuid", 400)).code, "INVALID_REQUEST");
assert.equal((await get("/api/customers?unknown=a", 400)).code, "INVALID_REQUEST");
assert.equal((await get("/api/customers?name=a&name=b", 400)).code, "INVALID_REQUEST");
assert.equal((await get("/api/customers?name=" + "a".repeat(121), 400)).code, "INVALID_REQUEST");
assert.equal((await get("/api/customers", 422)).fieldErrors[0].code, "SEARCH_CRITERION_REQUIRED");
assert.equal((await get("/api/customers?mobile=abc", 422)).fieldErrors[0].code, "INVALID_MOBILE");
assert.equal((await get("/api/customers?name=Rahul&customerRef=", 422)).fieldErrors[0].field, "customerRef");

if (process.env.CRM_TEST_DB) {
  assert.match(process.env.CRM_TEST_DB, /^agentic_crm_phase[45]_test_[a-z0-9_]+$/);
  const evidence = execFileSync(process.env.CRM_TEST_PSQL ?? "psql", [
    "-X", "-w", "-h", "127.0.0.1", "-d", process.env.CRM_TEST_DB, "-v", "ON_ERROR_STOP=1", "-qAtc",
    "SELECT operation, outcome, count(*), bool_and(draft_id IS NULL AND transaction_id IS NULL) FROM audit_events"
      + " WHERE operation IN ('CUSTOMER_SEARCH', 'CUSTOMER_DETAIL') AND correlation_id = '" + correlationId + "'"
      + " AND actor_ref = '" + session + "' GROUP BY operation, outcome ORDER BY operation, outcome;",
  ], { encoding: "utf8" }).trim();
  assert.deepEqual(evidence.split("\n"), [
    "CUSTOMER_DETAIL|FOUND|1|t",
    "CUSTOMER_DETAIL|NOT_FOUND|1|t",
    "CUSTOMER_SEARCH|FOUND|6|t",
    "CUSTOMER_SEARCH|NO_MATCH|3|t",
  ]);
  console.log("Lookup audit recorded only the authorized operations, outcomes, actor, and trace.");
}

console.log("Customer read smoke test passed against PostgreSQL fixtures.");
