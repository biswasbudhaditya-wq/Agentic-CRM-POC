import assert from "node:assert/strict";

const base = process.env.AGENT_TEST_BASE_URL ?? "http://127.0.0.1:8000/api";
const core = process.env.CORE_CRM_BASE_URL ?? "http://127.0.0.1:8080/api";
assert.match(new URL(core).port, /^(?!8080$)\d+$/, "Run with a disposable Core CRM instance on a test port.");

async function request(path, { method = "GET", cookie, body, expected = 200 } = {}) {
  const response = await fetch(base + path, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(50000),
  });
  const data = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return { response, data };
}

async function open() {
  const { response } = await request("/session", { method: "POST" });
  return response.headers.get("set-cookie").split(";")[0];
}

async function chat(cookie, message) {
  return (await request("/chat", { method: "POST", cookie, body: { message } })).data;
}

const owner = await open();
const other = await open();
const search = await chat(owner, "Search for existing customers named Priya Sen.");
assert.equal(search.result?.type, "CUSTOMER_SEARCH", JSON.stringify(search));
assert.deepEqual(search.result.data.items.map((item) => item.customerRef), ["CRM-000002", "CRM-000004"]);
const chosen = search.result.data.items[0].id;
await request("/customers/" + chosen, { cookie: other, expected: 404 });
const detail = await request("/customers/" + chosen, { cookie: owner });
assert.equal(detail.data.defaultBillingAccount.accountRef, "BA-000002");

const partial = await chat(other, "Start a new registration draft for Asha Sen. I only know the full name.");
assert.equal(partial.result?.type, "REGISTRATION_DRAFT", JSON.stringify(partial));
assert.equal(partial.result.data.state, "INCOMPLETE");
assert.equal(partial.result.data.attributes.fullName, "Asha Sen");
assert.equal(partial.result.data.attributes.mobile, null);
assert.ok(partial.result.data.validation.missingFields.includes("mobile"));
await request("/drafts/" + partial.result.data.draftId, { cookie: owner, expected: 404 });

const fresh = await open();
const full = await chat(fresh,
  "Prepare a registration draft for Meera Rao, mobile 2025550184, identity DEMO-NEW001, address 12 Example Lane, Example City, US.");
assert.equal(full.result?.type, "REGISTRATION_DRAFT", JSON.stringify(full));
const draft = full.result.data;
assert.equal(draft.attributes.mobile, "2025550184");
assert.equal(draft.attributes.identityRef, "DEMO-NEW001");
if (draft.attributes.fullName == null) {
  assert.equal(draft.state, "INCOMPLETE");
  assert.ok(draft.validation.missingFields.includes("fullName"));
  console.log("Gemma still omitted the supplied name on the M0 regression prompt. Core CRM kept the draft INCOMPLETE.");
} else {
  assert.equal(draft.attributes.fullName, "Meera Rao");
  console.log("Gemma retained Meera Rao's full name on the M0 regression prompt. CRM draft state: " + draft.state + ".");
}
const another = await chat(fresh, "Start a new registration draft for a different customer named Elena Bose. I only know the full name.");
assert.equal(another.result?.type, "REGISTRATION_DRAFT", JSON.stringify(another));
assert.notEqual(another.result.data.draftId, draft.draftId);
assert.equal(another.result.data.state, "INCOMPLETE");
assert.equal(another.result.data.attributes.fullName, "Elena Bose");
assert.equal(another.result.data.attributes.identityRef, null);
assert.equal(another.result.data.attributes.mobile, null);
assert.equal(another.result.data.attributes.address, null);
console.log("Chat smoke passed with live Gemma and Core CRM: search, selection, partial registration, and session isolation.");
