// Isolated SNAG-001/002 manual/browser fixture. Every API is intercepted; no live CRM/model/DB proxy.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../chatbot-ui/package.json', import.meta.url));
const { createServer } = await import(require.resolve('vite'));
const customer = { id: '60000000-0000-4000-8000-000000000021', customerRef: 'CRM-000021',
  fullName: 'Synthetic Previous Customer', mobileMasked: '******0121' };
const account = { id: '70000000-0000-4000-8000-000000000021', accountRef: 'BA-000021',
  type: 'POSTPAID', status: 'ACTIVE', isDefault: true, version: 1 };
const workspace = { contextVersion: 7, customer, account, draft: null, subscription: null, order: null,
  quote: null, advisory: null, allowedActions: ['SEARCH_CUSTOMER', 'READ_ACCOUNTS'] };
const metrics = { searchRequests: [], selectionWrites: 0, draftWrites: 0, blocked: [] };
const server = await createServer({ root: fileURLToPath(new URL('../chatbot-ui/', import.meta.url)),
  configFile: false, server: { host: '127.0.0.1', port: 3107, strictPort: true },
  plugins: [{ name: 'isolated-mobile-context-fixture', configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!req.url.startsWith('/api/') && req.url !== '/preview-metrics') return next();
      const path = new URL(req.url, 'http://fixture.invalid').pathname;
      const fixtures = { '/api/session': { status: 'ACTIVE' }, '/api/workspace': workspace,
        '/api/contextual-assistance/status': { enabled: true }, '/api/voice/availability': { enabled: false, available: false },
        ['/api/manual/customers/' + customer.id]: { ...customer, status: 'ACTIVE', email: null,
          address: null, defaultBillingAccount: { id: account.id, accountRef: account.accountRef, status: account.status } },
        ['/api/manual/customers/' + customer.id + '/accounts']: { items: [account], nextCursor: null } };
      let value = fixtures[path];
      if (path === '/api/manual/customers' && req.method === 'GET') {
        metrics.searchRequests.push(req.url); value = { items: [], hasMore: false };
      }
      if (path === '/api/workspace/selection') metrics.selectionWrites++;
      if (path.startsWith('/api/manual/drafts')) metrics.draftWrites++;
      if (path === '/preview-metrics') value = { ...metrics, workspace };
      if (!value) metrics.blocked.push({ method: req.method, path });
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.statusCode = value ? 200 : 503;
      res.end(JSON.stringify(value ?? { code: 'PREVIEW_ONLY', message: 'This isolated fixture blocks unconfigured operations.' }));
    });
  } }] });
await server.listen();
console.log('Isolated SNAG-001/002 fixture: http://127.0.0.1:3107/poc3/customers; metrics /preview-metrics. Ctrl-C to stop.');
