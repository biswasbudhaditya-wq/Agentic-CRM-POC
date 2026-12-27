import { useEffect, useRef, useState } from 'react';
import type { AccountSummary, CustomerDetail } from './crmRecords';
import type { CustomerTab } from './customerRoutes';

const tabs: { key: CustomerTab; label: string }[] = [{ key: 'customer', label: 'Overview' },
  { key: 'accounts', label: 'Accounts' }, { key: 'subscriptions', label: 'Subscriptions' },
  { key: 'orders', label: 'Orders' }, { key: 'billing', label: 'Billing' }];
export function CustomerTabs({ active, disabled, onTab }: {
  active: CustomerTab; disabled: boolean; onTab: (tab: CustomerTab) => void;
}) {
  const [focused, setFocused] = useState(active);
  const controls = useRef<(HTMLButtonElement | null)[]>([]);
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    setFocused(active);
    const selected = controls.current[tabs.findIndex((tab) => tab.key === active)], container = strip.current;
    if (selected && container) {
      const a = selected.getBoundingClientRect(), b = container.getBoundingClientRect();
      if (a.right > b.right || a.left < b.left) container.scrollLeft += a.left - b.left - 8;
    }
  }, [active]);
  return <nav ref={strip} className="cws-tabs" role="tablist" aria-label="Customer workspace">
    {tabs.map((tab, index) => <button key={tab.key} ref={(element) => { controls.current[index] = element; }}
      type="button" role="tab" id={'cws-tab-' + tab.key} aria-controls="cws-panel" aria-selected={active === tab.key}
      tabIndex={focused === tab.key ? 0 : -1} disabled={disabled} onFocus={() => setFocused(tab.key)}
      onClick={() => onTab(tab.key)} onKeyDown={(event) => {
        const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ?
          (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
        if (target !== null) { event.preventDefault(); controls.current[target]?.focus(); }
      }}>{tab.label}</button>)}
  </nav>;
}

export function CustomerWorkspaceHeader({ customer, accounts, selected, more, busy, disabled, onSelect, onMore, onCustomer }: {
  customer: CustomerDetail; accounts: AccountSummary[]; selected: AccountSummary | null; more: boolean;
  busy: boolean; disabled: boolean; onSelect: (id: string) => void; onMore: () => void; onCustomer: () => void;
}) {
  const choices = selected && !accounts.some((account) => account.id === selected.id) ? [selected, ...accounts] : accounts;
  return <section className="p3-card cws-header" aria-label="Customer and account context">
    <div className="cws-identity"><div className="cws-person"><span className="p3-customer-initials large" aria-hidden="true">
      {customer.fullName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
      <div><p className="p3-eyebrow">{customer.customerRef} · CUSTOMER 360</p><h1>{customer.fullName}</h1>
        <span className="p3-status" data-status={customer.status}>{customer.status}</span></div></div>
      <button type="button" className="p3-secondary" disabled={disabled} onClick={onCustomer}>Change customer</button></div>
    <div className="cws-scope"><div><label htmlFor="cws-account">Selected billing account</label>
      <select id="cws-account" value={selected?.id ?? ''} disabled={disabled || busy} onChange={(event) => onSelect(event.target.value)}>
        <option value="" disabled>Choose a billing account</option>
        {choices.map((account) => <option key={account.id} value={account.id}>{account.accountRef} · {account.type === 'POSTPAID' ? 'Postpaid' : 'Prepaid'} · {account.status}{account.isDefault ? ' · Default' : ''}</option>)}
      </select>{more && <button type="button" className="p3-text-action" disabled={disabled || busy} onClick={onMore}>Load more accounts</button>}
      {!choices.length && <p>No billing accounts are recorded. Open Accounts to create one.</p>}</div>
      <p>Subscriptions, orders and billing use this account. Your selection stays the same as you switch tabs.</p>
    </div>
  </section>;
}
