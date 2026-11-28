import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const agent = process.env.AGENT_TEST_BASE_URL ?? "http://127.0.0.1:8000/api";
const crm = process.env.CORE_CRM_BASE_URL ?? "http://127.0.0.1:8080/api";
const tool = process.env.CRM_TOOL_TOKEN;
const trusted = process.env.CRM_TRUSTED_ACTION_TOKEN;
const origin = process.env.CRM_UI_ORIGIN ?? "http://127.0.0.1:3000";
assert.ok(tool && trusted && tool !== trusted, "Configure distinct Core CRM service tokens.");
assert.match(new URL(crm).port, /^(?!8080$)\d+$/, "Use a disposable Core CRM instance on a test port.");

async function agentRequest(path, status, { method = "GET", cookie, headers = {} } = {}) {
  const trace = randomUUID();
  const response = await fetch(agent + path, {
    method, headers: { "X-Correlation-Id": trace, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    signal: AbortSignal.timeout(8000),
  });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(response.headers.get("x-correlation-id"), trace);
  if (status >= 400) assert.equal(body.correlationId, trace);
  return { response, body };
}

async function open(cookie) {
  const { response, body } = await agentRequest("/session", 200, { method: "POST", cookie, headers: { Origin: origin } });
  assert.deepEqual(body, { status: "ACTIVE" });
  const setCookie = response.headers.get("set-cookie");
  assert.match(setCookie, /^crm_session=[A-Za-z0-9_-]+;/);
  assert.match(setCookie, /; HttpOnly/i);
  assert.match(setCookie, /; SameSite=strict/i);
  assert.match(setCookie, /; Path=\/api(?:;|$)/i);
  return setCookie.split(";")[0];
}

async function coreWrite(path, session, body, token, key, expected) {
  const response = await fetch(crm + path, {
    method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: "Bearer " + token, "X-CSR-Session": session, "Content-Type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
    },
  });
  const payload = await response.json();
  assert.equal(response.status, expected, JSON.stringify(payload));
  return payload;
}

const forbidden = await agentRequest("/session", 403,
  { method: "POST", headers: { Origin: "http://127.0.0.1:3999" } });
assert.equal(forbidden.body.code, "FORBIDDEN");
const sessionA = await open();
assert.equal(await open(sessionA), sessionA);
const sessionB = await open();
assert.notEqual(sessionB, sessionA);
const owner = sessionA.split("=")[1];
const draft = await coreWrite("/customers/validate", owner, {
  attributes: {
    fullName: "Agent Test Fixture", mobile: "2025550194", identityRef: "DEMO-AGENTSESSION",
    address: { line1: "1 Example Lane", city: "Example City", countryCode: "US" },
  },
}, tool, null, 200);
assert.equal(draft.state, "READY");
const draftPath = "/drafts/" + draft.draftId;
assert.deepEqual((await agentRequest(draftPath, 200, { cookie: sessionA })).body, draft);
assert.equal((await agentRequest(draftPath, 401, { headers: { "X-CSR-Session": owner } })).body.code, "SESSION_REQUIRED");
assert.equal((await agentRequest(draftPath, 404, { cookie: sessionB, headers: { "X-CSR-Session": owner } })).body.code,
  "DRAFT_NOT_FOUND");
assert.equal((await agentRequest("/drafts/not-a-uuid", 400, { cookie: sessionA })).body.code, "INVALID_REQUEST");

const transactionId = randomUUID();
const transactionPath = "/transactions/" + transactionId;
assert.equal((await agentRequest(transactionPath, 404, { cookie: sessionA })).body.code, "TRANSACTION_NOT_FOUND");
const committed = await coreWrite("/customers", owner,
  { draftId: draft.draftId, version: draft.version, transactionId }, trusted, randomUUID(), 201);
assert.deepEqual((await agentRequest(transactionPath, 200, { cookie: sessionA })).body, committed);
assert.equal((await agentRequest(transactionPath, 404, { cookie: sessionB })).body.code, "TRANSACTION_NOT_FOUND");
if (process.env.CRM_SESSION_TTL_SECONDS) {
  await wait(Number(process.env.CRM_SESSION_TTL_SECONDS) * 1000 + 100);
  assert.equal((await agentRequest(transactionPath, 401, { cookie: sessionA })).body.code, "SESSION_REQUIRED");
  const replacement = await open(sessionA);
  assert.notEqual(replacement, sessionA);
  assert.equal((await agentRequest(transactionPath, 404, { cookie: replacement })).body.code, "TRANSACTION_NOT_FOUND");
}
console.log("Agent session smoke passed against Core CRM: cookie reuse, ownership, spoofed headers, errors, and expiry when configured.");
