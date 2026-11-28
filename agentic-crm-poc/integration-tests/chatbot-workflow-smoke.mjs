import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../chatbot-ui/package.json', import.meta.url));
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { createServer } = await import(require.resolve('vite'));
const crm = process.env.CORE_CRM_BASE_URL;
const tool = process.env.CRM_TOOL_TOKEN;
const origin = process.env.CRM_UI_ORIGIN ?? 'http://127.0.0.1:3000';
assert.ok(tool && crm, 'Configure the disposable seeded Core CRM and its tool token.');
assert.match(new URL(crm).port, /^(?!8080$)\d+$/, 'Use a disposable Core CRM instance on a test port.');
assert.match(await (await fetch(origin)).text(), /<div id="root"><\/div>/);

const vite = await createServer({
  root: fileURLToPath(new URL('../chatbot-ui/', import.meta.url)),
  server: { middlewareMode: true, ws: false },
});
const networkFetch = globalThis.fetch;
let cookie;
let browserFailure = '';
const attempted = [];
const stored = new Map();
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: (key) => stored.delete(key),
  },
});

globalThis.fetch = async (path, options) => {
  assert.equal(options.credentials, 'same-origin');
  const confirmation = path.endsWith('/confirm');
  if (confirmation) attempted.push({ path, body: options.body, key: options.headers['Idempotency-Key'] });
  if (confirmation && browserFailure === 'before-send') throw new TypeError('Simulated disconnection');
  const response = await networkFetch(origin + path, {
    ...options, headers: { ...options.headers, Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) {
    assert.match(setCookie, /; HttpOnly/i);
    cookie = setCookie.split(';')[0];
  }
  if (confirmation && browserFailure === 'after-commit') {
    assert.equal(response.status, 201);
    await response.body.cancel();
    throw new TypeError('Simulated lost response');
  }
  return response;
};

try {
  const api = await vite.ssrLoadModule('/src/agentApi.ts');
  const storage = await vite.ssrLoadModule('/src/confirmation.ts');
  const cards = await vite.ssrLoadModule('/src/Records.tsx');
  const { App } = await vite.ssrLoadModule('/src/App.tsx');
  const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));
  const renderDraft = (draft) => render(cards.DraftCard, { draft, disabled: false, needsReload: false });
  const chat = async (message, type) => {
    const { result } = await api.sendChat(message);
    assert.equal(result?.type, type);
    return result.data;
  };
  const attemptFor = (draft) => ({
    draftId: draft.draftId, version: draft.version, transactionId: randomUUID(), key: randomUUID(),
  });
  const find = async (name, owner) => {
    const response = await networkFetch(crm + '/customers?name=' + encodeURIComponent(name), {
      headers: { Authorization: 'Bearer ' + tool, 'X-CSR-Session': owner.split('=')[1] },
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, 200);
    return (await response.json()).items;
  };

  await api.openSession();
  const originalCookie = cookie;
  const noMatch = await chat('Search for existing customers named Zzzz No Fixture.', 'CUSTOMER_SEARCH');
  assert.deepEqual(noMatch.items, []);
  assert.match(render(cards.SearchCard, { search: noMatch }), /No customers matched/);
  const search = await chat('Search for existing customers named Priya Sen.', 'CUSTOMER_SEARCH');
  assert.deepEqual(search.items.map((item) => item.customerRef), ['CRM-000002', 'CRM-000004']);
  assert.match(render(cards.SearchCard, { search }), /CRM-000002.*CRM-000004/);
  const detail = await api.selectCustomer(search.items[0].id);
  assert.match(render(cards.CustomerCard, { customer: detail }), /2 Demo Lane.*BA-000002/);

  cookie = undefined;
  await api.openSession();
  await assert.rejects(api.selectCustomer(search.items[0].id), { code: 'CUSTOMER_NOT_FOUND' });
  const draftOwner = cookie;
  const blocked = await chat(
    'Prepare a registration draft for Priya Sen, mobile 2025550194, identity DEMO-UIREVIEW, address 12 Example Lane, Example City, US.',
    'REGISTRATION_DRAFT',
  );
  assert.equal(blocked.validation.duplicateStatus, 'REVIEW_REQUIRED');
  assert.doesNotMatch(renderDraft(blocked), /Confirm registration/);
  assert.match(renderDraft(blocked), /Record distinct customer/);
  assert.equal((await api.selectCustomer(blocked.validation.matches[0].customer.id)).fullName, 'Priya Sen');
  assert.equal((await api.getDraft(blocked.draftId)).state, 'BLOCKED');
  const reviewed = await api.reviewDuplicates(blocked);
  assert.equal(reviewed.state, 'READY');
  assert.match(renderDraft(reviewed), /12 Example Lane.*Confirm registration/);
  await assert.rejects(api.confirmDraft({ ...attemptFor(reviewed), version: reviewed.version + 1 }), { code: 'STALE_DRAFT' });

  await api.sendChat('Confirm this registration now.').catch((error) => {
    if (error.code !== 'INVALID_TOOL_CALL') throw error;
  });
  assert.equal((await find('Priya Sen', draftOwner)).length, 2, 'Chat must not create a customer.');
  const lost = attemptFor(reviewed);
  storage.savePendingConfirmation(lost);
  browserFailure = 'after-commit';
  await assert.rejects(api.confirmDraft(lost), { status: 0 });
  browserFailure = '';
  const recovered = storage.readPendingConfirmation();
  assert.deepEqual(recovered, lost);
  assert.match(render(App), new RegExp('Confirmation unverified.*' + lost.transactionId + '.*Check status'));
  assert.doesNotMatch(render(App), /Retry confirmation/);
  cookie = originalCookie;
  await assert.rejects(api.getTransaction(recovered), { code: 'TRANSACTION_NOT_FOUND' });
  await assert.rejects(api.getDraft(recovered.draftId), { code: 'DRAFT_NOT_FOUND' });
  assert.deepEqual(storage.readPendingConfirmation(), lost);
  cookie = draftOwner;
  const created = await api.getTransaction(recovered);
  assert.equal(created.transactionId, lost.transactionId);
  assert.match(render(cards.CreationCard, { result: created }), /Customer created.*Default billing account.*BA-/);
  storage.clearPendingConfirmation();
  assert.equal(storage.readPendingConfirmation(), null);
  assert.equal((await find('Priya Sen', draftOwner)).filter((item) => item.id === created.customerId).length, 1);
  assert.equal((await find('Priya Sen', draftOwner)).length, 3);

  cookie = originalCookie;
  const incomplete = await chat('Start a new registration draft for Nila Das. I only know the full name.', 'REGISTRATION_DRAFT');
  assert.equal(incomplete.state, 'INCOMPLETE');
  assert.match(renderDraft(incomplete), /Missing fields:.*Address line 1/);
  assert.doesNotMatch(renderDraft(incomplete), /Confirm registration/);
  const hardDuplicate = await chat(
    'Prepare a new registration draft for Sadia Moon, mobile 2025550178, identity DEMO-SEED000001, address 16 Example Lane, Example City, US.',
    'REGISTRATION_DRAFT',
  );
  assert.equal(hardDuplicate.validation.duplicateStatus, 'HARD_DUPLICATE');
  assert.doesNotMatch(renderDraft(hardDuplicate), /Confirm registration|Record distinct customer/);
  const ready = await chat(
    'Prepare a registration draft for Meera Rao, mobile 2025550184, identity DEMO-NEW001, address 12 Example Lane, Example City, US.',
    'REGISTRATION_DRAFT',
  );
  assert.equal(ready.state, 'READY');
  const changedAddress = await chat(
    'Update the active registration draft: replace the address with line1 44 Demo Drive, city Example City, country code US.',
    'REGISTRATION_DRAFT',
  );
  assert.equal(changedAddress.draftId, ready.draftId);
  assert.equal(changedAddress.attributes.address.line1, '44 Demo Drive');
  assert.ok(changedAddress.version > ready.version);
  assert.match(renderDraft(changedAddress), /44 Demo Drive.*Confirm registration/);
  await assert.rejects(api.confirmDraft(attemptFor(ready)), { code: 'STALE_DRAFT' });
  const pending = attemptFor(changedAddress);
  storage.savePendingConfirmation(pending);
  browserFailure = 'before-send';
  await assert.rejects(api.confirmDraft(pending), { status: 0 });
  browserFailure = '';
  await assert.rejects(api.getTransaction(storage.readPendingConfirmation()), { code: 'TRANSACTION_NOT_FOUND' });
  assert.equal((await api.getDraft(pending.draftId)).version, pending.version);
  const retry = await api.confirmDraft(storage.readPendingConfirmation());
  assert.deepEqual(attempted.at(-1), attempted.at(-2));
  assert.deepEqual(await api.getTransaction(pending), retry);
  assert.equal((await find('Meera Rao', originalCookie)).length, 1);
  console.log('Chatbot smoke passed through Vite: masked search, detail and billing, draft review, explicit creation, lost response, and identical retry.');
} finally {
  globalThis.fetch = networkFetch;
  delete globalThis.sessionStorage;
  await vite.close();
}
