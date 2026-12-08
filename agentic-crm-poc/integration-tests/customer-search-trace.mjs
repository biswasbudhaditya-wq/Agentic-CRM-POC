import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const searchPrompt = 'Search for existing customers named Priya Sen.';

const agent = 'ai-agent/agent/';
const ui = 'chatbot-ui/src/';
const crm = 'crm-backend/src/main/java/com/agenticcrm/core/';
const sources = {
  chat_request: [
    [ui + 'App.tsx', 'submit (browser entry point)'],
    [ui + 'agentApi.ts', 'sendChat → request (browser entry point)'],
    ['chatbot-ui/vite.config.ts', 'localServer.proxy (configuration)'],
    [agent + 'main.py', 'chat_turn → require_ui_origin → require_session'],
  ],
  ollama_request: [
    [agent + 'chat.py', 'ChatService.turn'],
    [agent + 'ollama_client.py', 'OllamaClient.chat'],
    [agent + 'http_json.py', 'read_json'],
  ],
  ollama_response: [
    [agent + 'ollama_client.py', 'OllamaClient.chat'],
    [agent + 'tools.py', 'parse_tool_call'],
  ],
  crm_request: [
    [agent + 'chat.py', 'ChatService._execute'],
    [agent + 'crm_client.py', 'CrmClient.search → _CrmTransport._request'],
    [crm + 'CustomerController.java', 'search'],
    [crm + 'CrmRequests.java', 'handle → authorize'],
    [crm + 'CustomerController.java', 'searchCustomers'],
    [crm + 'CustomerQueries.java', 'search → summary'],
  ],
  crm_response: [
    [crm + 'CustomerQueries.java', 'recordLookup'],
    [agent + 'crm_client.py', '_CrmTransport._request'],
  ],
  chat_response: [
    [agent + 'chat.py', 'ChatService._apply_result → return from ChatService._execute'],
    [agent + 'main.py', 'chat_turn'],
    [ui + 'agentApi.ts', 'sendChat (browser response handler)'],
    [ui + 'App.tsx', 'submit → setSearch (browser response handler)'],
    [ui + 'Records.tsx', 'SearchCard (browser rendering)'],
  ],
};

const maxBytes = 1_048_576;

function jsonOrText(text) {
  try { return JSON.parse(text); } catch { return text; }
}

async function modelBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Oversize model request');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const body = JSON.parse(bytes.toString('utf8'));
  const messages = body.messages;
  if (messages?.length !== 2 || messages[0]?.role !== 'system' ||
      messages[1]?.role !== 'user' || messages[1]?.content !== searchPrompt) {
    throw new Error('Unexpected input for fixed synthetic trace');
  }
  return { bytes, body };
}

export async function withCustomerSearchTrace({ ollamaUrl, crmUrl, model }, run) {
  const steps = [];
  const newEvent = (event, data) => steps.push({
    step: steps.length + 1, event, at: new Date().toISOString(),
    sources: (sources[event] ?? []).map(([file, functionName]) => ({ file, function: functionName })), ...data,
  });
  const scope = '/' + randomUUID();
  const modelPath = scope + '/ollama/api/chat';
  const crmPath = scope + '/crm/api/customers';
  const attempted = new Set();
  const server = createServer(async (request, reply) => {
    let kind;
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const modelCall = request.method === 'POST' && url.pathname === modelPath && !url.search;
      const crmCall = request.method === 'GET' && url.pathname === crmPath;
      if (!modelCall && !crmCall) {
        reply.writeHead(404).end();
        return;
      }
      kind = modelCall ? 'ollama' : 'crm';
      if (attempted.has(kind)) {
        reply.writeHead(409).end();
        return;
      }
      attempted.add(kind);

      const path = modelCall ? '/api/chat' : '/api/customers' + url.search;
      const outboundUrl = modelCall ? ollamaUrl + path : crmUrl + '/customers' + url.search;
      const headers = { Accept: 'application/json' };
      let outgoing;
      if (modelCall) {
        outgoing = await modelBody(request);
        headers['Content-Type'] = 'application/json';
      } else {
        for (const name of ['authorization', 'x-csr-session', 'x-correlation-id']) {
          if (typeof request.headers[name] === 'string') headers[name] = request.headers[name];
        }
      }
      newEvent(kind + '_request', { method: request.method, path, ...(outgoing ? { body: outgoing.body } : {}) });
      const response = await fetch(outboundUrl, {
        method: request.method, headers, body: outgoing?.bytes,
        redirect: 'error', signal: AbortSignal.timeout(modelCall ? 44_000 : 4_000),
      });
      const body = await response.text();
      if (Buffer.byteLength(body) > maxBytes) throw new Error('Oversize upstream response');
      const correlationId = response.headers.get('x-correlation-id');
      newEvent(kind + '_response', { status: response.status, body: jsonOrText(body),
        ...(correlationId ? { correlationId } : {}) });
      reply.writeHead(response.status, { 'Content-Type': 'application/json',
        ...(correlationId ? { 'X-Correlation-Id': correlationId } : {}) }).end(body);
    } catch (error) {
      newEvent('capture_failure', { upstream: kind, errorType: error.name });
      reply.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        code: 'TRACE_CAPTURE_FAILED', message: 'The synthetic trace proxy could not complete the exchange.',
      }));
    }
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + scope;
  let status = 'failed';
  try {
    await run({ ollamaBase: base + '/ollama', crmBase: base + '/crm/api', record: newEvent });
    assert.deepEqual(steps.map(({ event }) => event), [
      'chat_request', 'ollama_request', 'ollama_response', 'crm_request', 'crm_response', 'chat_response',
    ]);
    const [request, , ollamaResponse, crmRequest, crmResponse, chatResponse] = steps;
    const tool = ollamaResponse.body.message.tool_calls[0].function;
    assert.equal(tool.name, 'search_customer');
    assert.deepEqual(tool.arguments, { name: 'Priya Sen' });
    assert.equal(crmRequest.path, '/api/customers?name=Priya+Sen');
    assert.equal(crmResponse.correlationId, request.correlationId);
    assert.deepEqual(crmResponse.body, chatResponse.body.result.data);
    status = 'passed';
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    const dir = fileURLToPath(new URL('./evidence/', import.meta.url));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'customer-search-trace-' + new Date().toISOString().replaceAll(':', '-') +
      '-' + randomUUID().slice(0, 8) + '.json');
    writeFileSync(path, JSON.stringify({
      scenario: 'PoC 1 synthetic customer search', status, model,
      sourceNotes: 'HTTP exchanges were observed. Source annotations map each exchange to the code. Browser entry points and rendering are shown for reference.',
      steps,
    }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log('Customer search trace: ' + path);
  }
}
