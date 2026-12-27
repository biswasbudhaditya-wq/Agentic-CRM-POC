import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

const origin = 'http://127.0.0.1:3000';
const root = '/billing-investigations';

export async function withBillingSearchModel(action, registration, followUp) {
  const modelCalls = [];
  const server = createServer(async (request, response) => {
    try {
      // Model protocol fixture includes the production adapter's readiness reads.
      // These are empty/model metadata operations, never counted as inference.
      if(request.url==='/api/ps'&&request.method==='GET'){
        response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({models:[{name:'gemma4:e4b',context_length:8192}]}));return;
      }
      if(request.url==='/api/generate'&&request.method==='POST'){
        const chunks=[];for await(const chunk of request)chunks.push(chunk);
        const body=JSON.parse(Buffer.concat(chunks));assert.equal(body.prompt,'');assert.deepEqual(body.options,{temperature:0,num_ctx:8192});
        response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({done:true}));return;
      }
      assert.equal(request.url, '/api/chat');
      assert.equal(request.method, 'POST');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const { messages, tools } = JSON.parse(Buffer.concat(chunks));
      const last = messages.at(-1);
      assert.equal(last.role, 'user');
      const names = tools.map(({ function: tool }) => tool.name);
      const registering = registration && last.content === registration.message && names.includes('prepare_customer_creation');
      const name = registering ? 'prepare_customer_creation' : names.includes('search_customer') ? 'search_customer' : names[0];
      if (name === 'search_billing_customers') assert.deepEqual(names, [name]);
      modelCalls.push(name);
      const customerRef = last.content.match(/CRM-\d{6}/)?.[0];
      const argumentsForTool = registering ? { attributes: registration.attributes } : name.startsWith('search_')
        ? (customerRef ? { customerRef } : null)
        : { changeRef: tools[0].function.parameters.properties.changeRef.enum[0] };
      const scripted = name.startsWith('read_') ? followUp?.(name, argumentsForTool) : undefined;
      if (scripted?.unavailable) {
        response.writeHead(503, { 'Content-Type': 'application/json' }).end('{}');
        return;
      }
      const message = scripted?.message ?? (argumentsForTool
        ? { role: 'assistant', tool_calls: [{ function: { name, arguments: argumentsForTool } }] }
        : { role: 'assistant', content: 'FINISH' });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ message }));
    } catch {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ code: 'TEST_MODEL_ERROR' }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await action(`http://127.0.0.1:${server.address().port}`, modelCalls);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

export async function verifyBillingIntake(base, modelCalls, checkReadOnly) {
  let checks = 0;
  async function request(path, { body, cookie, status = 200, code, requestOrigin = origin } = {}) {
    checks += 1;
    const correlation = randomUUID();
    const headers = { Origin: requestOrigin, 'X-Correlation-Id': correlation };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const result = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(6000),
    });
    assert.equal(result.status, status, path);
    assert.equal(result.headers.get('x-correlation-id'), correlation);
    const data = await result.json();
    if (path.startsWith(root)) {
      assert.equal(result.headers.get('cache-control'), 'no-store');
      assert.equal(data.correlationId, correlation);
    }
    if (code) assert.equal(data.code, code);
    return path === '/session' ? result.headers.get('set-cookie').split(';')[0] : data;
  }

  const cookie = await request('/session', { body: {} });
  const other = await request('/session', { body: {} });
  const start = (body, options = {}) => request(root, { body, cookie, ...options });
  const choose = (offer, body, options = {}) => request(`${root}/${offer.runId}/selection`, {
    body: { id: offer.choices.items[0].id, version: offer.version, kind: 'CUSTOMER', ...body }, cookie, ...options,
  });
  await start({ message: 'Find CRM-000031' }, { cookie: null, status: 401, code: 'SESSION_REQUIRED' });
  await start({ message: 'Find CRM-000031' }, { requestOrigin: 'http://127.0.0.1:3001', status: 403, code: 'FORBIDDEN' });
  await start({ message: 'Find CRM-000031', customerId: randomUUID() }, { status: 400, code: 'INVALID_REQUEST' });
  await start({ message: 'Why is the bill higher?', useSelectedCustomer: true }, { status: 409, code: 'INVESTIGATION_CONTEXT_CHANGED' });
  assert.deepEqual(modelCalls, []);
  assert.equal((await start({ message: 'Why is the bill higher?' })).reason, 'SEARCH_CRITERIA_REQUIRED');
  assert.equal((await start({ message: 'Check the bill for CRM-999999' })).reason, 'NO_CUSTOMER_MATCH');

  for (const [reference, status, reason, delta] of [
    ['CRM-000031', 'EXPLAINED', 'RECONCILED', '120.00'],
    ['CRM-000037', 'NO_INCREASE', 'NO_DISCREPANCY', '0.00'],
    ['CRM-000038', 'NO_INCREASE', 'BILL_DECREASED', '-40.00'],
    ['CRM-000039', 'INCONCLUSIVE', 'MISSING_INVOICE', null],
  ]) {
    const offer = await start({ message: `Why did the bill change for ${reference}?` });
    assert.equal(offer.status, 'NEEDS_CUSTOMER');
    assert.equal(offer.account, null);
    assert.equal(offer.comparison, null);
    assert.equal(offer.choices.items.length, 1);
    assert.equal(offer.choices.items[0].customerRef, reference);
    await choose(offer, {}, { cookie: other, status: 404, code: 'INVESTIGATION_NOT_FOUND' });
    await choose(offer, { id: randomUUID() }, { status: 422, code: 'INVALID_SELECTION' });
    const result = await choose(offer);
    assert.equal(result.version, 2);
    assert.equal(result.status, status);
    assert.equal(result.reason, reason);
    assert.equal(result.account.accountRef, reference.replace('CRM-', 'BA-'));
    if (status === 'EXPLAINED') {
      assert.equal(result.findings[0].causeCode, 'ROAMING_USAGE_CHANGE');
      assert.deepEqual(result.findings[0].evidenceRefs, result.evidence.map((evidence) => evidence.ref));
      assert.equal(result.evidence.length, 2);
    } else {
      assert.deepEqual(result.evidence, []);
      assert.deepEqual(result.findings, []);
    }
    if (delta === null) {
      assert.equal(result.comparison, null);
    } else {
      assert.equal(result.comparison.delta, delta);
      assert.equal(result.comparison.changes.length, delta === '0.00' ? 2 : 1);
      assert.ok(!('id' in result.comparison.current));
      assert.ok(result.comparison.changes.every((change) => !('componentId' in change) && 'changeRef' in change));
    }
    await choose(offer, {}, { status: 409, code: 'INVESTIGATION_CONTEXT_CHANGED' });
  }
  checkReadOnly();

  const chat = await request('/chat', { body: { message: 'Find CRM-000031' }, cookie });
  const [match] = chat.result.data.items;
  await request(`/customers/${match.id}`, { cookie });
  const beforeExplicitSelection = modelCalls.length;
  const selected = await start({ message: 'Why did this bill increase?', useSelectedCustomer: true });
  assert.equal(selected.customer.id, match.id);
  assert.equal(selected.status, 'EXPLAINED');
  assert.deepEqual(modelCalls.slice(beforeExplicitSelection), []);
  assert.equal(selected.executionPolicy,'LARGEST_SUPPORTED_FIRST_V1');
  assert.equal(selected.modelRequests,0);
  console.log(`${checks} agent HTTP intake and follow-up checks passed with live Core CRM, PostgreSQL, and scripted model replies.`);
}
