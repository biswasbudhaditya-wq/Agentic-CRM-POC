import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

test('SNAG-001: frontend blocks invalid mobile before fetch and preserves exact valid criteria', async () => {
  const require = createRequire(new URL('../chatbot-ui/package.json', import.meta.url));
  const { createServer } = await import(require.resolve('vite'));
  const vite = await createServer({ root: fileURLToPath(new URL('../chatbot-ui/', import.meta.url)),
    configFile: false, server: { middlewareMode: true, ws: false } });
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    const { searchCustomers } = await vite.ssrLoadModule('/src/traditionalApi.ts');
    globalThis.fetch = async (path) => {
      calls.push(path);
      return new Response(JSON.stringify({ items: [], hasMore: false }), { status: 200 });
    };
    for (const mobile of ['', '1234567', '123456789', '12345678901', '123456789012345', '123-456-7890',
      '+911234567890', ' 1234567890', '1234567890 ', '0123456789\n', '0123456789\r\n',
      '１２３４５６７８９０', '١٢٣٤٥٦٧٨٩٠', '123456789a', null, 1234567890]) {
      await assert.rejects(searchCustomers({ mobile }), error => error.code === 'INVALID_MOBILE' && error.message.includes('exactly 10 digits'));
    }
    assert.deepEqual(calls, [], 'invalid mobile values must never reach fetch');
    for (const criteria of [{ mobile: '0123456789' }, { mobile: '9909087633' }, { name: 'Priya Sen' },
      { customerRef: 'CRM-000021' }, { name: 'Priya Sen', mobile: '0123456789' }]) {
      await searchCustomers(criteria);
      assert.deepEqual(Object.fromEntries(new URL(calls.at(-1), 'http://fixture.invalid').searchParams), criteria);
    }
    assert.equal(calls.length, 5);
  } finally { globalThis.fetch = originalFetch; await vite.close(); }
});
