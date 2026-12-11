import { useEffect, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import { catalogAddons, catalogDetail, listCatalog, type CatalogAddonPage, type CatalogFilter,
  type CatalogOffering, type CatalogPage } from './catalogApi';

const initialFilter: CatalogFilter = { lifecycle: 'ACTIVE', role: '', connectionType: '', asOf: '' };
const sample = (ref: string, name: string, role: CatalogOffering['role'], amount: string,
  characteristics: Record<string, unknown>, lifecycle: CatalogOffering['lifecycle'] = 'ACTIVE'): CatalogOffering => ({
  id: '00000000-0000-4000-8000-000000000001', offeringRef: ref, revision: 1, name,
  catalogRevision: 'CAT-DEMO-1', specificationRef: role === 'ADDON' ? 'ADD-DATA' : 'PLAN-POST',
  specificationRevision: lifecycle === 'RETIRED' ? 1 : 2,
  specificationValidFrom: lifecycle === 'RETIRED' ? '2026-11-01' : '2026-12-01',
  specificationValidTo: lifecycle === 'RETIRED' ? '2026-12-01' : null,
  role, connectionType: role === 'ADDON' ? 'BOTH' : 'POSTPAID', lifecycle,
  validFrom: lifecycle === 'RETIRED' ? '2026-11-01' : '2026-12-01',
  validTo: lifecycle === 'RETIRED' ? '2026-12-01' : null, characteristics,
  charges: [{ chargeCode: 'RENTAL', kind: 'RECURRING', applicableConnectionType: 'POSTPAID',
    netAmount: amount, currency: 'INR', period: 'MONTH', taxRateBps: 1800,
    validFrom: lifecycle === 'RETIRED' ? '2026-11-01' : '2026-12-01',
    validTo: lifecycle === 'RETIRED' ? '2026-12-01' : null },
    ...(role === 'ADDON' ? [{ chargeCode: 'RENTAL', kind: 'RECURRING' as const,
      applicableConnectionType: 'PREPAID' as const, netAmount: amount, currency: 'INR' as const,
      period: '30_DAYS' as const, taxRateBps: 1800, validFrom: '2026-12-01', validTo: null }] : [])],
});
const previewItems: CatalogOffering[] = [
  sample('POST-499', 'Connect 499', 'BASE_PLAN', '499.00', { dataGb: 75, ottTier: 'BASIC' }),
  sample('POST-399', 'Smart 399', 'BASE_PLAN', '399.00', { dataGb: 50, ottTier: 'NONE' }),
  sample('DATA10', 'Data 10 GB', 'ADDON', '99.00', { dataGb: 10, addonCategory: 'DATA' }),
  sample('POST-OLD', 'Legacy 249', 'BASE_PLAN', '249.00', { dataGb: 100, ottTier: 'NONE' }, 'RETIRED'),
].map((item, index) => ({ ...item, id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}` }));

const validity = (from: string, to: string | null) => to
  ? `${from} to ${to} (end exclusive)` : `from ${from}; no end date`;
const period = (value: string | null) => value === 'MONTH' ? 'per month' : value === '30_DAYS' ? 'per 30 days' : 'one time';
const benefit = (offering: CatalogOffering) => {
  const value = offering.characteristics;
  const parts: string[] = [];
  if (typeof value.dataGb === 'number') parts.push(`${value.dataGb} GB data`);
  if (typeof value.familySharedDataGb === 'number') parts.push(`${value.familySharedDataGb} GB shared data`);
  if (typeof value.ottTier === 'string' && value.ottTier !== 'NONE') parts.push(`${value.ottTier} OTT`);
  if (value.roamingZone === 'DEMO_A') parts.push(`Demo zone A · ${value.roamingDataGb} GB / ${value.roamingDays} days`);
  return parts.join(' · ') || 'No separate data benefit';
};

type Props = { selectedRef: string | null; onOpen: (ref: string) => void; onBack: () => void;
  active: boolean; staticMode?: boolean; onExpired?: (error: AgentRequestError) => void };

export function CatalogBrowser({ selectedRef, onOpen, onBack, active, staticMode = false, onExpired }: Props) {
  const [filter, setFilter] = useState<CatalogFilter>(initialFilter);
  const [page, setPage] = useState<CatalogPage | null>(null);
  const [detail, setDetail] = useState<CatalogOffering | null>(null);
  const [addons, setAddons] = useState<CatalogAddonPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<AgentRequestError | null>(null);
  const [stale, setStale] = useState(false);
  const generation = useRef(0);
  const revision = useRef<string | null>(null);
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;

  useEffect(() => {
    if (staticMode) {
      const items = previewItems.filter((item) => (filter.lifecycle === 'ALL' || item.lifecycle === filter.lifecycle) &&
        (!filter.role || item.role === filter.role) &&
        (!filter.connectionType || item.connectionType === filter.connectionType || item.connectionType === 'BOTH'));
      setPage({ catalogRevision: 'CAT-DEMO-1', items, nextCursor: null });
      setDetail(selectedRef ? previewItems.find((item) => item.offeringRef === selectedRef) ?? null : null);
      setAddons(selectedRef === 'POST-499' ? { catalogRevision: 'CAT-DEMO-1', baseOfferingId: previewItems[0].id,
        items: [{ offering: previewItems[2], maxQuantity: 1 }] } : null);
      return;
    }
    if (!active) { setPage(null); setDetail(null); return; }
    const current = ++generation.current;
    const controller = new AbortController();
    setLoading(true); setError(null); setPage(null); setDetail(null); setAddons(null);
    const load = async () => {
      const result = await listCatalog(selectedRef ? { ...filter, lifecycle: 'ALL', asOf: '' } : filter,
        undefined, undefined, selectedRef ?? undefined, controller.signal);
      if (current !== generation.current) return;
      if (revision.current && revision.current !== result.catalogRevision) setStale(true);
      revision.current = result.catalogRevision;
      if (selectedRef) {
        const match = result.items.find((item) => item.offeringRef === selectedRef);
        if (!match) { setPage(result); return; }
        const loaded = await catalogDetail(match.id, result.catalogRevision, controller.signal);
        if (current !== generation.current) return;
        setDetail(loaded); setPage(result);
        if (loaded.role === 'BASE_PLAN' && loaded.lifecycle === 'ACTIVE') {
          const compatible = await catalogAddons(loaded.id, result.catalogRevision, controller.signal);
          if (current === generation.current) setAddons(compatible);
        }
      } else setPage(result);
    };
    void load().catch((cause) => {
      if (current !== generation.current || controller.signal.aborted) return;
      const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Catalog could not load.', 0);
      setError(problem);
      if (problem.status === 401) expiredRef.current?.(problem);
      if (problem.code === 'CATALOG_CHANGED') setStale(true);
    }).finally(() => { if (current === generation.current) setLoading(false); });
    return () => { controller.abort(); generation.current++; };
  }, [active, selectedRef, filter, staticMode]);

  async function more() {
    if (staticMode || !page?.nextCursor || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true); setError(null);
    try {
      const next = await listCatalog(filter, page.catalogRevision, page.nextCursor);
      if (current !== generation.current) return;
      if (next.catalogRevision !== page.catalogRevision) { setStale(true); setPage(null); return; }
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (cause) {
      if (current !== generation.current) return;
      const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Could not load more offerings.', 0);
      setError(problem);
      if (problem.status === 401) expiredRef.current?.(problem);
      if (problem.code === 'CATALOG_CHANGED') { setStale(true); setPage(null); }
    } finally { setLoadingMore(false); }
  }

  const title = selectedRef ? detail?.name ?? selectedRef : 'Product catalog';
  return <section className="p3-catalog" aria-labelledby="p3-catalog-title">
    <div className="p3-catalog-head"><div><p className="p3-eyebrow">COMMERCIAL DEFINITIONS</p>
      <h2 id="p3-catalog-title">{title}</h2><p>Fictional mobile offers. Browsing does not buy or activate a service.</p></div>
      <span className="p3-catalog-revision">{page?.catalogRevision ?? 'Catalog loading'}</span></div>
    {staticMode && <p className="p3-catalog-preview" role="status">Layout preview · example catalog records</p>}
    {stale && <div className="p3-catalog-alert" role="status">The published catalog revision changed. Review the current offerings before continuing.
      <button type="button" onClick={() => { setStale(false); revision.current = null; onBack(); }}>Show current catalog</button></div>}
    {error && <div className="p3-catalog-alert" role="alert"><strong>{error.message}</strong>
      {error.correlationId && <small>Reference: {error.correlationId}</small>}
      <button type="button" onClick={() => setFilter({ ...filter })}>Retry catalog read</button></div>}
    {!selectedRef && <div className="p3-card p3-catalog-filters" aria-label="Catalog filters">
      <label>Lifecycle<select value={filter.lifecycle} onChange={(event) => setFilter({ ...filter, lifecycle: event.target.value as CatalogFilter['lifecycle'] })}>
        <option value="ACTIVE">Current</option><option value="RETIRED">Retired</option><option value="ALL">All</option></select></label>
      <label>Category<select value={filter.role} onChange={(event) => setFilter({ ...filter, role: event.target.value as CatalogFilter['role'] })}>
        <option value="">All</option><option value="BASE_PLAN">Rate plans</option><option value="ADDON">Add-ons</option><option value="SUBSCRIPTION">Subscription parents</option></select></label>
      <label>Connection<select value={filter.connectionType} onChange={(event) => setFilter({ ...filter, connectionType: event.target.value as CatalogFilter['connectionType'] })}>
        <option value="">Both</option><option value="POSTPAID">Postpaid</option><option value="PREPAID">Prepaid</option></select></label>
      <label>Effective on<input type="date" value={filter.asOf} onChange={(event) => setFilter({ ...filter, asOf: event.target.value })} /></label>
    </div>}
    {selectedRef && <button className="p3-secondary p3-catalog-back" type="button" onClick={onBack}>← All offerings</button>}
    {loading && <p className="p3-catalog-status" role="status">Loading catalog…</p>}
    {!loading && !error && selectedRef && !detail && <div className="p3-card p3-catalog-status">No offering matches this reference in the published catalog.</div>}
    {!loading && !error && !selectedRef && page?.items.length === 0 && <div className="p3-card p3-catalog-status">No offerings match these filters. Adjust the date or lifecycle.</div>}
    {!selectedRef && page && <div className="p3-catalog-grid">{page.items.map((item) => <article className="p3-card p3-catalog-card" key={item.id}>
      <div className="p3-catalog-card-top"><span className="p3-catalog-ref">{item.offeringRef}</span>
        <span className={`p3-catalog-status-label ${item.lifecycle === 'RETIRED' ? 'is-retired' : ''}`}>{item.lifecycle}</span></div>
      <h3>{item.name}</h3><p>{benefit(item)}</p><p className="p3-catalog-meta">{item.role.replace('_', ' ')} · {item.connectionType}</p>
      <p className="p3-catalog-money">{item.charges.filter((charge) => Number(charge.netAmount) > 0)
        .map((charge) => `₹${charge.netAmount} net ${period(charge.period)} (${charge.applicableConnectionType.toLowerCase()})`).join(' · ') || 'No direct charge'}</p>
      <small>Available {validity(item.validFrom, item.validTo)}</small>
      <button type="button" className="p3-secondary" onClick={() => onOpen(item.offeringRef)}>View details</button>
    </article>)}</div>}
    {!selectedRef && page?.nextCursor && <button type="button" className="p3-secondary p3-catalog-more" disabled={loadingMore} onClick={() => void more()}>{loadingMore ? 'Loading…' : 'Load more offerings'}</button>}
    {detail && <div className="p3-catalog-detail"><article className="p3-card"><div className="p3-catalog-card-top"><span className="p3-catalog-ref">{detail.offeringRef}</span>
      <span className={`p3-catalog-status-label ${detail.lifecycle === 'RETIRED' ? 'is-retired' : ''}`}>{detail.lifecycle}</span></div>
      <h3>Benefits and classification</h3><p>{benefit(detail)}</p><p>{detail.role.replace('_', ' ')} · {detail.connectionType} · specification {detail.specificationRef} rev {detail.specificationRevision}</p>
      <dl><dt>Specification validity</dt><dd>{validity(detail.specificationValidFrom, detail.specificationValidTo)}</dd>
        <dt>Offering validity</dt><dd>{validity(detail.validFrom, detail.validTo)}</dd></dl>
      {detail.lifecycle === 'RETIRED' && <p className="p3-catalog-warning">Historical definition · unavailable for a new configuration.</p>}</article>
      <article className="p3-card"><h3>Charge definitions</h3>{detail.charges.length === 0 ? <p>No direct charge. Related line plans carry applicable charges.</p> :
        <div className="p3-catalog-charge-list">{detail.charges.map((charge) => <div key={charge.chargeCode + charge.applicableConnectionType}>
          <strong>₹{charge.netAmount} net {period(charge.period)}</strong><span>{charge.chargeCode} · {charge.applicableConnectionType}</span>
          <small>Tax policy {charge.taxRateBps / 100}% synthetic · {validity(charge.validFrom, charge.validTo)}</small></div>)}</div>}</article>
      {detail.role === 'BASE_PLAN' && <article className="p3-card"><h3>Compatible add-ons</h3><p>Explicit catalog combinations only; customer qualification is a separate step.</p>
        {addons?.items.length ? <ul>{addons.items.map((item) => <li key={item.offering.id}>{item.offering.offeringRef} · {item.offering.name} · max {item.maxQuantity} per line</li>)}</ul> : <p>No active compatible add-ons listed.</p>}</article>}
    </div>}
  </section>;
}

export function CatalogPreview() {
  const [ref, setRef] = useState<string | null>(null);
  return <div className="p3-preview p3-live"><a className="p3-skip" href="#p3-main">Skip to content</a>
    <header className="p3-header"><div className="p3-brand"><span className="p3-brand-mark">P</span><span><strong>POC</strong><small>Telecom CRM</small></span></div><span className="p3-preview-pill">CATALOG PREVIEW</span></header>
    <main id="p3-main" className="p3-main p3-catalog-preview-main"><CatalogBrowser selectedRef={ref} onOpen={setRef} onBack={() => setRef(null)} active staticMode /></main>
  </div>;
}
