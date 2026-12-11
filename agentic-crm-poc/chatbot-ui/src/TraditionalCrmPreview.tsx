import { useEffect, useState, type FormEvent } from 'react';
import type { CustomerDetail, CustomerSummary, Draft } from './crmRecords';

type Screen = 'home' | 'customers' | 'new-customer' | 'customer' | 'accounts';
type AccountSummary = {
  id: string;
  accountRef: string;
  type: 'POSTPAID' | 'PREPAID';
  status: 'ACTIVE';
  isDefault: boolean;
  version: number;
};

const customer: CustomerDetail = {
  id: 'a0000000-0000-4000-8000-000000000034',
  customerRef: 'CRM-000034',
  fullName: 'Asha Menon',
  mobileMasked: '+91 •••• ••2419',
  status: 'ACTIVE',
  email: 'asha.menon@example.test',
  address: { line1: '42 Lake View Road', line2: null, city: 'Bengaluru', region: 'Karnataka', postalCode: '560001', countryCode: 'IN' },
  defaultBillingAccount: { id: 'a0000000-0000-4000-8002-000000000034', accountRef: 'BA-000034', status: 'ACTIVE' },
};
const otherCustomer: CustomerSummary = {
  id: 'a0000000-0000-4000-8000-000000000035',
  customerRef: 'CRM-000035', fullName: 'Ravi Nair', mobileMasked: '+91 •••• ••8057',
};
const accounts: AccountSummary[] = [
  { id: customer.defaultBillingAccount!.id, accountRef: 'BA-000034', type: 'POSTPAID', status: 'ACTIVE', isDefault: true, version: 1 },
  { id: 'a0000000-0000-4000-8002-000000000134', accountRef: 'BA-000134', type: 'PREPAID', status: 'ACTIVE', isDefault: false, version: 1 },
];
const exampleDraft: Draft = {
  draftId: 'c0000000-0000-4000-8000-000000000034', version: 4, state: 'BLOCKED',
  attributes: {
    fullName: 'Neha Shah', mobile: '+919876543210', identityRef: 'DEMO-NEHA-001', email: 'neha.shah@example.test',
    address: { line1: '18 Garden Lane', line2: null, city: 'Pune', region: 'Maharashtra', postalCode: '411001', countryCode: 'IN' },
  },
  validation: { missingFields: [], fieldErrors: [], duplicateStatus: 'REVIEW_REQUIRED', matches: [{ customer: otherCustomer, matchedBy: ['NAME'] }] },
  expiresAt: '2026-12-10T12:00:00Z',
};

const paths: Record<Screen, string> = {
  home: '/poc3-preview', customers: '/poc3-preview/customers', 'new-customer': '/poc3-preview/customers/new',
  customer: '/poc3-preview/customers/CRM-000034', accounts: '/poc3-preview/accounts',
};
function screenFromPath(): Screen {
  const path = window.location.pathname;
  if (path.endsWith('/customers/new')) return 'new-customer';
  if (path.includes('/customers/CRM-')) return 'customer';
  if (path.endsWith('/customers')) return 'customers';
  if (path.endsWith('/accounts')) return 'accounts';
  return 'home';
}

export function Glyph({ name }: { name: 'grid' | 'person' | 'wallet' | 'spark' | 'arrow' | 'search' | 'menu' }) {
  const common = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  const strokes = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.5-4 3.5-6 8-6s7.5 2 8 6" /></>,
    wallet: <><rect x="3" y="6" width="18" height="14" rx="2" /><path d="M3 9V6a2 2 0 0 1 2-2h13" /><path d="M16 13h5v4h-5a2 2 0 0 1 0-4Z" /></>,
    spark: <><path d="m12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z" /><path d="m19 17 .6 1.4L21 19l-1.4.6L19 21l-.6-1.4L17 19l1.4-.6L19 17Z" /></>,
    arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  };
  return <svg {...common}>{strokes[name]}</svg>;
}

export function TraditionalCrmPreview() {
  const [screen, setScreen] = useState<Screen>(screenFromPath);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const onPopState = () => setScreen(screenFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function go(next: Screen) {
    window.history.pushState(null, '', paths[next]);
    setScreen(next);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearched(true);
  }

  const matches = [customer].filter((item) =>
    !searched || !query.trim() || `${item.fullName} ${item.customerRef} ${item.mobileMasked}`.toLowerCase().includes(query.trim().toLowerCase()));
  const title = {
    home: 'Good morning, CSR', customers: 'Find a customer', 'new-customer': 'Register a customer',
    customer: 'Customer 360', accounts: 'Billing accounts',
  }[screen];
  const section = {
    home: 'Overview', customers: 'Customers', 'new-customer': 'Customers / New',
    customer: 'Customers / CRM-000034', accounts: 'Accounts',
  }[screen];

  return (
    <div className="p3-preview">
      <a className="p3-skip" href="#p3-main">Skip to content</a>
      <header className="p3-header">
        <div className="p3-brand"><span className="p3-brand-mark" aria-hidden="true">P</span><span><strong>POC</strong><small>Telecom CRM</small></span></div>
        <button type="button" className="p3-mobile-menu" aria-expanded={menuOpen} aria-controls="p3-nav" onClick={() => setMenuOpen((value) => !value)}><Glyph name="menu" /><span>Menu</span></button>
        <div className="p3-header-right"><span className="p3-preview-pill">STATIC PREVIEW</span><span className="p3-header-separator" /><span className="p3-avatar" aria-hidden="true">CS</span><span className="p3-header-user">CSR demo</span></div>
      </header>
      <div className="p3-frame">
        <nav id="p3-nav" className={`p3-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Primary navigation">
          <p className="p3-nav-caption">WORKSPACE</p>
          <button type="button" className={screen === 'home' ? 'is-active' : ''} aria-current={screen === 'home' ? 'page' : undefined} onClick={() => go('home')}><Glyph name="grid" /> Overview</button>
          <button type="button" className={['customers', 'new-customer', 'customer'].includes(screen) ? 'is-active' : ''} aria-current={['customers', 'new-customer', 'customer'].includes(screen) ? 'page' : undefined} onClick={() => go('customers')}><Glyph name="person" /> Customers</button>
          <button type="button" className={screen === 'accounts' ? 'is-active' : ''} aria-current={screen === 'accounts' ? 'page' : undefined} onClick={() => go('accounts')}><Glyph name="wallet" /> Accounts</button>
          <p className="p3-nav-caption p3-nav-caption-later">LATER MILESTONES</p>
          <span className="p3-nav-future">Subscriptions</span><span className="p3-nav-future">Catalog</span><span className="p3-nav-future">Orders</span><span className="p3-nav-future">Analytics</span>
          <div className="p3-nav-bottom"><a href="/">Open existing CRM agent <Glyph name="arrow" /></a><span>PoC 3 · M2 layout preview</span></div>
        </nav>
        <main id="p3-main" className="p3-main">
          <div className="p3-breadcrumb">{section} <span> / </span> Static example</div>
          <div className="p3-page-heading"><div><p className="p3-eyebrow">TRADITIONAL CRM</p><h1>{title}</h1><p className="p3-subtitle">{screen === 'home' ? 'Your customer workspace, ready for the next conversation.' : 'Layout preview with fictional, contract-shaped data. No business action is sent.'}</p></div>{screen === 'customers' && <button className="p3-primary" type="button" onClick={() => go('new-customer')}>New customer <Glyph name="arrow" /></button>}</div>
          <div className="p3-preview-note" role="note"><span className="p3-note-dot" /> Screen preview · All records below are fictional examples. The existing CRM agent remains available from the navigation.</div>
          {screen === 'home' && <Home go={go} />}
          {screen === 'customers' && <Customers go={go} query={query} setQuery={setQuery} search={search} matches={matches} searched={searched} />}
          {screen === 'new-customer' && <NewCustomer />}
          {screen === 'customer' && <Customer360 go={go} />}
          {screen === 'accounts' && <Accounts go={go} />}
          <footer className="p3-footer">Synthetic PoC environment <span>•</span> No live customer data in this preview</footer>
        </main>
      </div>
    </div>
  );
}

function Home({ go }: { go: (screen: Screen) => void }) {
  return <div className="p3-content-grid"><div className="p3-content-primary">
    <section className="p3-hero"><div><p className="p3-eyebrow">CUSTOMER WORKSPACE</p><h2>One place for every customer conversation.</h2><p>Find a customer, review their account context, or start a registration. This preview shows the planned manual path.</p><button type="button" className="p3-hero-action" onClick={() => go('customers')}>Find a customer <Glyph name="arrow" /></button></div><div className="p3-hero-art" aria-hidden="true"><div className="p3-hero-orbit one"/><div className="p3-hero-orbit two"/><div className="p3-hero-orbit three"/><span>360°</span></div></section>
    <div className="p3-section-heading"><h2>Quick tasks</h2><span>Manual workspace</span></div>
    <div className="p3-quick-grid"><button type="button" className="p3-task-card" onClick={() => go('customers')}><span className="p3-task-icon"><Glyph name="search" /></span><strong>Find customer</strong><small>Search and open a customer record</small><Glyph name="arrow" /></button><button type="button" className="p3-task-card" onClick={() => go('new-customer')}><span className="p3-task-icon"><Glyph name="person" /></span><strong>Register customer</strong><small>Review a new customer before creation</small><Glyph name="arrow" /></button><button type="button" className="p3-task-card" onClick={() => go('accounts')}><span className="p3-task-icon"><Glyph name="wallet" /></span><strong>View accounts</strong><small>See default and additional accounts</small><Glyph name="arrow" /></button></div>
    <div className="p3-section-heading"><h2>Example customer</h2><span>Sample record</span></div><div className="p3-sample-row"><span className="p3-customer-initials">AM</span><div><strong>{customer.fullName}</strong><small>{customer.customerRef} · {customer.mobileMasked}</small></div><span className="p3-status">Active</span><button type="button" className="p3-text-action" onClick={() => go('customer')}>Open record <Glyph name="arrow" /></button></div>
  </div><aside className="p3-aside"><div className="p3-side-card"><div className="p3-side-icon"><Glyph name="spark" /></div><p className="p3-eyebrow">ASSISTANCE</p><h2>AI when you need it.</h2><p>The existing CRM agent remains available. This manual preview makes no model calls.</p><a href="/">Open CRM agent <Glyph name="arrow" /></a></div><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">WORKSPACE STATUS</p><h3>Layout preview</h3><p>Customer records and actions on these screens are static examples. Live integration follows in later M2 tasks.</p></div></aside></div>;
}

function Customers({ go, query, setQuery, search, matches, searched }: { go: (screen: Screen) => void; query: string; setQuery: (value: string) => void; search: (event: FormEvent<HTMLFormElement>) => void; matches: CustomerSummary[]; searched: boolean }) {
  return <div className="p3-content-grid"><div className="p3-content-primary"><section className="p3-card"><div className="p3-card-head"><div><h2>Customer search</h2><p>Search the sample records by name, mobile or customer reference.</p></div></div><form className="p3-search-form" onSubmit={search}><label htmlFor="p3-search">Customer name, mobile or reference</label><div><span aria-hidden="true"><Glyph name="search" /></span><input id="p3-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. Asha Menon or CRM-000034" /><button type="submit" className="p3-primary">Search</button></div></form></section><div className="p3-section-heading"><h2>{searched ? 'Sample search results' : 'Sample customers'}</h2><span>{matches.length} shown</span></div><section className="p3-card p3-results" aria-label="Customer results">{matches.length ? matches.map((item) => <div className="p3-result-row" key={item.id}><span className="p3-customer-initials">{item.fullName.split(' ').map((part) => part[0]).join('')}</span><div><strong>{item.fullName}</strong><small>{item.customerRef} · {item.mobileMasked}</small></div><span className="p3-status">Active</span><button type="button" className="p3-text-action" onClick={() => go('customer')}>View example <Glyph name="arrow" /></button></div>) : <div className="p3-empty"><strong>No sample customers found</strong><p>Refine this preview search, or open the registration layout.</p><button type="button" className="p3-secondary" onClick={() => go('new-customer')}>View registration</button></div>}</section></div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">SEARCH BEHAVIOR</p><h2>Deliberate selection</h2><p>Live search will show masked records and require you to select one before loading details. It will not create a customer from a search result.</p></div></aside></div>;
}

function NewCustomer() {
  return <div className="p3-content-grid"><div className="p3-content-primary"><section className="p3-card"><div className="p3-card-head"><div><p className="p3-eyebrow">STEP 1 OF 3 · EXAMPLE</p><h2>Customer details</h2><p>Example input shape for a fictional registration draft.</p></div><span className="p3-draft-badge">Draft v{exampleDraft.version}</span></div><div className="p3-form-grid"><label>Full name<input value={exampleDraft.attributes.fullName ?? ''} readOnly /></label><label>Mobile number<input value="+91 •••• ••3210" readOnly /></label><label>Email<input value={exampleDraft.attributes.email ?? ''} readOnly /></label><label>Synthetic identity reference<input value="DEMO-••••-001" readOnly /></label><label className="p3-form-wide">Primary address<input value={`${exampleDraft.attributes.address?.line1}, ${exampleDraft.attributes.address?.city}, ${exampleDraft.attributes.address?.region}`} readOnly /></label></div><p className="p3-form-footnote">Fields are read-only in this layout preview. The live form will validate and save a draft through the non-AI gateway.</p></section><section className="p3-card p3-review-card"><div className="p3-card-head"><div><p className="p3-eyebrow">STEP 2 OF 3 · EXAMPLE</p><h2>Duplicate review</h2></div><span className="p3-warning-badge">Review needed</span></div><p>A similar name was found. The CSR must inspect the candidate and record a decision for this exact draft version before confirmation.</p><div className="p3-duplicate"><span className="p3-customer-initials">RN</span><div><strong>{otherCustomer.fullName}</strong><small>{otherCustomer.customerRef} · Name match</small></div><span>Review candidate</span></div></section></div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">STEP 3 OF 3</p><h2>Confirm deliberately</h2><p>The live flow will show the reviewed draft version, duplicate decision and a recoverable transaction reference before any trusted write.</p><div className="p3-preview-disabled">Confirmation unavailable in static preview</div></div></aside></div>;
}

function Customer360({ go }: { go: (screen: Screen) => void }) {
  return <div className="p3-content-grid"><div className="p3-content-primary"><section className="p3-card p3-customer-overview"><div className="p3-customer-title"><span className="p3-customer-initials large">AM</span><div><p className="p3-eyebrow">{customer.customerRef}</p><h2>{customer.fullName}</h2><span className="p3-status">Active customer</span></div></div><div className="p3-detail-grid"><div><small>Mobile</small><strong>{customer.mobileMasked}</strong></div><div><small>Email</small><strong>{customer.email}</strong></div><div><small>Primary address</small><strong>{customer.address?.city}, {customer.address?.region}</strong></div></div></section><div className="p3-section-heading"><h2>Customer overview</h2><span>Sample record</span></div><div className="p3-summary-grid"><button type="button" onClick={() => go('accounts')}><small>Billing accounts</small><strong>2</strong><span>View accounts <Glyph name="arrow" /></span></button><div><small>Subscriptions</small><strong>0</strong><span>None yet</span></div><div><small>Orders</small><strong>0</strong><span>None yet</span></div></div><section className="p3-card p3-empty-section"><div><h2>Subscriptions</h2><p>No subscriptions have been created for this sample customer.</p></div><span>Available in a later milestone</span></section><section className="p3-card p3-empty-section"><div><h2>Orders and bills</h2><p>There are no orders or generated bills in this example.</p></div><span>No records to show</span></section></div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">DEFAULT ACCOUNT</p><h2>{customer.defaultBillingAccount?.accountRef}</h2><p>Postpaid · Active</p><button type="button" className="p3-secondary" onClick={() => go('accounts')}>See all accounts <Glyph name="arrow" /></button></div></aside></div>;
}

function Accounts({ go }: { go: (screen: Screen) => void }) {
  return <div className="p3-content-grid"><div className="p3-content-primary"><section className="p3-card"><div className="p3-card-head"><div><p className="p3-eyebrow">SELECTED CUSTOMER</p><h2>{customer.fullName}</h2><p>{customer.customerRef} · {customer.mobileMasked}</p></div><button type="button" className="p3-secondary" onClick={() => go('customer')}>View customer</button></div></section><div className="p3-section-heading"><h2>Accounts</h2><span>{accounts.length} sample accounts</span></div><section className="p3-card p3-account-list" aria-label="Billing accounts">{accounts.map((account) => <div className="p3-account-row" key={account.id}><span className="p3-account-icon"><Glyph name="wallet" /></span><div><strong>{account.accountRef}</strong><small>{account.type === 'POSTPAID' ? 'Postpaid' : 'Prepaid'} · {account.status.toLowerCase()}</small></div>{account.isDefault && <span className="p3-default-badge">Default</span>}</div>)}</section><section className="p3-card p3-empty-section"><div><h2>Account billing</h2><p>No generated bills are available for these sample accounts.</p></div><span>No records to show</span></section></div><aside className="p3-aside"><div className="p3-side-card p3-side-quiet"><p className="p3-eyebrow">NEW ACCOUNT · EXAMPLE</p><h2>Review before creation</h2><p>Live account creation will require a selected customer, account type, explicit confirmation and a recoverable transaction reference. It will not change the default account.</p><div className="p3-preview-disabled">Creation unavailable in static preview</div></div></aside></div>;
}
