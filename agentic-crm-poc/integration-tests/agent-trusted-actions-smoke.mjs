import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const agent = process.env.AGENT_TEST_BASE_URL ?? "http://127.0.0.1:8000/api";
const crm = process.env.CORE_CRM_BASE_URL ?? "http://127.0.0.1:8080/api";
const tool = process.env.CRM_TOOL_TOKEN;
const origin = process.env.CRM_UI_ORIGIN ?? "http://127.0.0.1:3000";
assert.ok(tool, "Set CRM_TOOL_TOKEN for the disposable CRM fixture.");
assert.match(new URL(crm).port, /^(?!8080$)\d+$/, "Use a disposable Core CRM instance on a test port.");

async function request(path, status, { method = "GET", cookie, body, key, browserOrigin = origin } = {}) {
  const trace = randomUUID();
  const response = await fetch(agent + path, {
    method, headers: { Origin: browserOrigin, "X-Correlation-Id": trace,
      ...(cookie ? { Cookie: cookie } : {}), ...(key ? { "Idempotency-Key": key } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  assert.equal(response.headers.get("x-correlation-id"), trace);
  if (status >= 400) assert.equal(payload.correlationId, trace);
  return { response, payload };
}

async function session() {
  const { response } = await request("/session", 200, { method: "POST" });
  return response.headers.get("set-cookie").split(";")[0];
}

const ownerCookie = await session();
const otherCookie = await session();
const owner = ownerCookie.split("=")[1];
const fixture = await fetch(crm + "/customers/validate", {
  method: "POST", headers: { Authorization: "Bearer " + tool, "X-CSR-Session": owner, "Content-Type": "application/json" },
  body: JSON.stringify({ attributes: {
    fullName: "Priya Sen", mobile: "2025550194", identityRef: "DEMO-TRUSTEDAGENT",
    address: { line1: "1 Example Lane", city: "Example City", countryCode: "US" },
  } }),
  signal: AbortSignal.timeout(8000),
});
assert.equal(fixture.status, 200);
const draft = await fixture.json();
assert.equal(draft.state, "BLOCKED");
const draftPath = "/drafts/" + draft.draftId;
const reviewPath = draftPath + "/duplicate-review";
const confirmPath = draftPath + "/confirm";
const transactionId = randomUUID();
const key = randomUUID();
const confirm = { method: "POST", cookie: ownerCookie, key, body: { version: draft.version, transactionId } };
const transactionPath = "/transactions/" + transactionId;

const chat = await request("/chat", 503, { method: "POST", cookie: ownerCookie,
  body: { message: "Confirm this registration now." } });
assert.equal(chat.payload.code, "MODEL_UNAVAILABLE");
assert.equal((await request(transactionPath, 404, { cookie: ownerCookie })).payload.code, "TRANSACTION_NOT_FOUND");
assert.equal((await request(confirmPath, 409, confirm)).payload.code, "DUPLICATE_REVIEW_REQUIRED");

const candidates = draft.validation.matches.map((entry) => entry.customer.id);
const review = { method: "POST", cookie: ownerCookie,
  body: { version: draft.version, decision: "DISTINCT_CUSTOMER", candidateIds: candidates } };
assert.equal((await request(reviewPath, 403, { ...review, browserOrigin: "http://127.0.0.1:3999" })).payload.code,
  "FORBIDDEN");
assert.equal((await request(reviewPath, 404, { ...review, cookie: otherCookie })).payload.code, "DRAFT_NOT_FOUND");
assert.equal((await request(reviewPath, 400, { ...review, body: { ...review.body, candidateIds: [candidates[0], candidates[0]] } })).payload.code,
  "INVALID_REQUEST");
const reviewed = (await request(reviewPath, 200, review)).payload;
assert.equal(reviewed.state, "READY");
assert.equal(reviewed.validation.duplicateStatus, "RESOLVED");

confirm.body.version = reviewed.version;
assert.equal((await request(confirmPath, 403, { ...confirm, browserOrigin: "http://127.0.0.1:3999" })).payload.code,
  "FORBIDDEN");
assert.equal((await request(confirmPath, 401, { ...confirm, cookie: null })).payload.code, "SESSION_REQUIRED");
assert.equal((await request(confirmPath, 404, { ...confirm, cookie: otherCookie })).payload.code, "DRAFT_NOT_FOUND");
assert.equal((await request(confirmPath, 400, { ...confirm, key: null })).payload.code, "INVALID_REQUEST");
const created = (await request(confirmPath, 201, confirm)).payload;
assert.equal(created.transactionId, transactionId);
assert.equal(created.status, "SUCCEEDED");
assert.ok(created.customerId && created.billingAccountId);
assert.deepEqual((await request(confirmPath, 201, confirm)).payload, created);
assert.deepEqual((await request(transactionPath, 200, { cookie: ownerCookie })).payload, created);
assert.equal((await request(transactionPath, 404, { cookie: otherCookie })).payload.code, "TRANSACTION_NOT_FOUND");
console.log("Trusted agent actions passed with Ollama unavailable: review, confirmation, ownership, origin, and identical replay.");
