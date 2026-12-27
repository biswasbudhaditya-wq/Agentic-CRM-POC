export type Screen = 'home' | 'customers' | 'new-customer' | 'customer' | 'accounts' | 'catalog' |
  'matching' | 'advisor' | 'new-subscription' | 'quote' | 'subscriptions' | 'orders' | 'resources' | 'billing' | 'analytics';
export type CustomerTab = 'customer' | 'accounts' | 'subscriptions' | 'orders' | 'billing';
export type WorkspaceRoute = { screen: Screen; customerRef: string | null; accountRef: string | null;
  catalogRef: string | null; quoteId: string | null; orderId: string | null; invoiceId: string | null;
  subscriptionId: string | null; invalid: boolean };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const customerTab = (screen: Screen): CustomerTab | null => (screen === 'quote' || screen === 'new-subscription') ? 'subscriptions' :
  ['customer', 'accounts', 'subscriptions', 'orders', 'billing'].includes(screen) ? screen as CustomerTab : null;

export function readWorkspaceRoute(pathname: string, search = ''): WorkspaceRoute {
  const route: WorkspaceRoute = { screen: 'home', customerRef: null, accountRef: null,
    catalogRef: null, quoteId: null, orderId: null, invoiceId: null, subscriptionId: null, invalid: false };
  const query = new URLSearchParams(search), account = query.get('account');
  if (query.getAll('account').length > 1 || account !== null && !/^BA-[0-9]{6,}$/.test(account)) route.invalid = true;
  route.accountRef = account;
  let parts: string[];
  try { parts = pathname.replace(/\/$/, '').split('/').slice(1).map(decodeURIComponent); }
  catch { return { ...route, invalid: true }; }
  if (parts.some((part) => /[\u0000-\u001f/\\]/.test(part))) return { ...route, invalid: true };
  if (parts[0] !== 'poc3') return { ...route, invalid: true };
  if (parts.length === 1) return route;
  let domain = parts[1], detail = parts[2];
  if (domain === 'customers') {
    route.screen = 'customers';
    if (parts.length === 2) return route;
    if (detail === 'new' && parts.length === 3) return { ...route, screen: 'new-customer' };
    route.screen = 'customer'; route.customerRef = detail;
    if (!/^CRM-[0-9]{6,}$/.test(detail ?? '')) route.invalid = true;
    if (parts.length === 3) return route;
    domain = parts[3]; detail = parts[4];
    if (!['accounts', 'subscriptions', 'orders', 'billing', 'quotes'].includes(domain) || parts.length > 5)
      return { ...route, invalid: true };
  } else if (parts.length > 3) return { ...route, invalid: true };
  const screens: Record<string, Screen> = { accounts: 'accounts', subscriptions: 'subscriptions', orders: 'orders',
    billing: 'billing', quotes: 'quote', catalog: 'catalog', match: 'matching', advisor: 'advisor',
    resources: 'resources', analytics: 'analytics' };
  if (!(domain in screens)) return { ...route, invalid: true };
  route.screen = screens[domain];
  if (domain === 'subscriptions' && detail === 'new') return { ...route, screen: 'new-subscription' };
  if (detail !== undefined) {
    if (domain === 'catalog') route.catalogRef = detail;
    else if (!uuid.test(detail)) route.invalid = true;
    else if (domain === 'quotes') route.quoteId = detail;
    else if (domain === 'orders') route.orderId = detail;
    else if (domain === 'billing') route.invoiceId = detail;
    else if (domain === 'subscriptions') route.subscriptionId = detail;
    else route.invalid = true;
  } else if (domain === 'quotes') route.invalid = true;
  return route;
}

export function workspacePath(screen: Screen, ref?: string, customerRef?: string | null, accountRef?: string | null): string {
  const tab = customerTab(screen), customer = screen === 'customer' ? ref ?? customerRef : customerRef;
  if (tab && customer) {
    const base = '/poc3/customers/' + encodeURIComponent(customer);
    const suffix = screen === 'customer' ? '' : screen === 'new-subscription' ? '/subscriptions/new' : '/' + (screen === 'quote' ? 'quotes' : screen) +
      (ref ? '/' + encodeURIComponent(ref) : '');
    return base + suffix + (accountRef ? '?account=' + encodeURIComponent(accountRef) : '');
  }
  const paths: Record<Screen, string> = { home: '/poc3', customers: '/poc3/customers', 'new-customer': '/poc3/customers/new',
    'new-subscription': '/poc3/subscriptions/new', customer: '/poc3/customers', accounts: '/poc3/accounts', subscriptions: '/poc3/subscriptions', orders: '/poc3/orders',
    billing: '/poc3/billing', quote: '/poc3/quotes', catalog: '/poc3/catalog', matching: '/poc3/match', advisor: '/poc3/advisor',
    resources: '/poc3/resources', analytics: '/poc3/analytics' };
  return paths[screen] + (ref ? '/' + encodeURIComponent(ref) : '');
}
