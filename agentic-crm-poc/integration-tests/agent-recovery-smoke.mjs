import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";

const core = process.env.CORE_CRM_BASE_URL;
const tool = process.env.CRM_TOOL_TOKEN;
const trusted = process.env.CRM_TRUSTED_ACTION_TOKEN;
assert.ok(tool && trusted && tool !== trusted, "Configure distinct service tokens.");
assert.match(new URL(core).port, /^(?!8080$)\d+$/, "Use a disposable Core CRM instance on a test port.");
const origin = "http://127.0.0.1:3000";
const port = Number(process.env.AGENT_RECOVERY_TEST_PORT ?? 18081);
const agent = "http://127.0.0.1:" + port + "/api";

let crmMode = "forward";
let modelMode = "invalidTool";
let crmCalls = 0;
let confirmationCalls = 0;
let dropped = null;

async function listen(handler) {
  const server = createServer((request, response) => {
    Promise.resolve().then(() => handler(request, response)).catch(() => {
      response.writeHead(500, { "Content-Type": "application/json" }).end('{"code":"FIXTURE_ERROR","message":"Fixture failed."}');
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, url: "http://127.0.0.1:" + server.address().port };
}

const crmProxy = await listen(async (request, response) => {
  crmCalls += 1;
  if (crmMode === "disconnect") return request.socket.destroy();
  if (crmMode === "malformed") return response.end("{");
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const action = request.method === "POST" && request.url === "/api/customers";
  if (action) confirmationCalls += 1;
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) =>
    ["authorization", "content-type", "x-csr-session", "x-correlation-id", "idempotency-key"].includes(name)));
  const upstream = await fetch(new URL(core).origin + request.url, {
    method: request.method, headers, body: body.length ? body : undefined, signal: AbortSignal.timeout(8000),
  });
  const upstreamBody = await upstream.text();
  if (action && crmMode === "dropCommit" && upstream.status === 201) {
    dropped = JSON.parse(upstreamBody);
    crmMode = "forward";
    return request.socket.destroy();
  }
  response.writeHead(upstream.status, { "Content-Type": "application/json" }).end(upstreamBody);
});

const modelProxy = await listen((request, response) => {
  if (modelMode === "disconnect") return request.socket.destroy();
  if (modelMode === "malformed") return response.end("{");
  const name = modelMode === "invalidTool" ? "confirm_customer_creation" : "search_customer";
  const args = modelMode === "invalidTool" ? {} : { name: "" };
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
    message: { role: "assistant", tool_calls: [{ function: { name, arguments: args } }] },
  }));
});

let child;
let logs = "";
try {
  child = spawn(".venv/bin/python", ["-m", "uvicorn", "agent.main:app", "--host", "127.0.0.1", "--port", String(port)], {
    cwd: new URL("../ai-agent/", import.meta.url),
    env: { ...process.env, CORE_CRM_BASE_URL: crmProxy.url + "/api", OLLAMA_BASE_URL: modelProxy.url,
      CRM_UI_ORIGIN: origin, CRM_SESSION_TTL_SECONDS: "3600" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { logs = (logs + chunk).slice(-4000); });
  for (let attempt = 0; attempt < 100 && !logs.includes("Uvicorn running"); attempt += 1) {
    if (child.exitCode !== null) throw new Error(logs);
    await wait(50);
  }
  assert.match(logs, /Uvicorn running/);

  async function request(path, status, { cookie, method = "GET", body, key } = {}) {
    const trace = randomUUID();
    const response = await fetch(agent + path, {
      method, headers: { Origin: origin, "X-Correlation-Id": trace, ...(cookie ? { Cookie: cookie } : {}),
        ...(key ? { "Idempotency-Key": key } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    assert.equal(response.headers.get("x-correlation-id"), trace);
    if (status >= 400) assert.equal(payload.correlationId, trace);
    return { response, payload };
  }

  const session = await request("/session", 200, { method: "POST" });
  const cookie = session.response.headers.get("set-cookie").split(";")[0];
  const owner = cookie.split("=")[1];
  const chat = { method: "POST", cookie, body: { message: "Test fixture request." } };
  for (const [mode, status, code] of [
    ["disconnect", 503, "MODEL_UNAVAILABLE"], ["malformed", 502, "MODEL_INVALID_RESPONSE"],
    ["invalidTool", 422, "INVALID_TOOL_CALL"], ["invalidArguments", 422, "INVALID_TOOL_CALL"],
  ]) {
    modelMode = mode;
    assert.equal((await request("/chat", status, chat)).payload.code, code);
  }
  assert.equal(crmCalls, 0, "Invalid model responses must never reach Core CRM.");

  const missingId = randomUUID();
  const path = "/transactions/" + missingId;
  crmMode = "disconnect";
  assert.equal((await request(path, 503, { cookie })).payload.code, "CRM_UNAVAILABLE");
  crmMode = "malformed";
  assert.equal((await request(path, 502, { cookie })).payload.code, "CRM_INVALID_RESPONSE");
  crmMode = "forward";
  assert.equal((await request(path, 404, { cookie })).payload.code, "TRANSACTION_NOT_FOUND");

  const fixture = await fetch(core + "/customers/validate", {
    method: "POST", headers: { Authorization: "Bearer " + tool, "X-CSR-Session": owner, "Content-Type": "application/json" },
    body: JSON.stringify({ attributes: {
      fullName: "Recovery Fixture Five", mobile: "2025550196", identityRef: "DEMO-RECOVERYFIVE",
      address: { line1: "1 Demo Lane", city: "Example City", countryCode: "US" },
    } }),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(fixture.status, 200);
  const draft = await fixture.json();
  assert.equal(draft.state, "READY");
  const transactionId = randomUUID();
  const confirmPath = "/drafts/" + draft.draftId + "/confirm";
  const confirm = { method: "POST", cookie, key: randomUUID(), body: { version: draft.version, transactionId } };
  const rejected = await request(confirmPath, 409, { ...confirm, body: { ...confirm.body, version: draft.version + 1 } });
  assert.equal(rejected.payload.code, "STALE_DRAFT");
  const previousCalls = confirmationCalls;

  crmMode = "dropCommit";
  const uncertain = (await request(confirmPath, 504, confirm)).payload;
  assert.equal(uncertain.code, "CONFIRMATION_OUTCOME_UNKNOWN");
  assert.equal(uncertain.transactionId, transactionId);
  assert.equal(confirmationCalls, previousCalls + 1, "The agent must not automatically retry.");
  assert.ok(dropped);
  const recovered = (await request("/transactions/" + transactionId, 200, { cookie })).payload;
  assert.deepEqual(recovered, dropped);
  assert.deepEqual((await request(confirmPath, 201, confirm)).payload, recovered);
  assert.equal(confirmationCalls, previousCalls + 2);
  const matching = await fetch(core + "/customers?name=Recovery%20Fixture%20Five", {
    headers: { Authorization: "Bearer " + tool, "X-CSR-Session": owner }, signal: AbortSignal.timeout(8000),
  });
  assert.equal(matching.status, 200);
  const matches = (await matching.json()).items;
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, recovered.customerId);
  const detail = await fetch(core + "/customers/" + recovered.customerId, {
    headers: { Authorization: "Bearer " + tool, "X-CSR-Session": owner }, signal: AbortSignal.timeout(8000),
  });
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).defaultBillingAccount.id, recovered.billingAccountId);
  console.log("Recovery smoke passed: upstream failures, invalid tools, stale rejection, dropped commit response, and same-key recovery.");
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, "exit");
    child.kill("SIGTERM");
    await stopped;
  }
  for (const proxy of [crmProxy, modelProxy]) proxy.server.close();
}
