import { useEffect, useState } from 'react';
import { AgentRequestError } from './agentApi';

type Resource = { resourceRef: string; resourceType: 'SIM' | 'MSISDN'; syntheticIdentifier: string;
  status: 'AVAILABLE' | 'RESERVED' | 'ASSIGNED' };
type Page = { items: Resource[]; nextCursor: string | null };
type Filter = 'ALL' | 'SIM' | 'MSISDN';

async function readResources(type: Filter, cursor?: string): Promise<Page> {
  const query = new URLSearchParams({ type, limit: '20' });
  if (cursor) query.set('cursor', cursor);
  const response = await fetch('/api/resources?' + query, { credentials: 'same-origin', cache: 'no-store' });
  const body: unknown = await response.json();
  if (!response.ok) {
    const error = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'Resource enquiry failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined);
  }
  if (!body || typeof body !== 'object') throw new AgentRequestError('Invalid resource response.', 502);
  const page = body as Record<string, unknown>;
  if (!Array.isArray(page.items) || !page.items.every((item) => item && typeof item === 'object' &&
      /^(SIM|MSISDN)-[0-9]{6}$/.test((item as Resource).resourceRef) &&
      ['SIM', 'MSISDN'].includes((item as Resource).resourceType) &&
      new RegExp((item as Resource).resourceType === 'SIM' ? '^[0-9]{15}$' : '^[0-9]{10}$')
        .test((item as Resource).syntheticIdentifier) &&
      ['AVAILABLE', 'RESERVED', 'ASSIGNED'].includes((item as Resource).status)) ||
      page.nextCursor !== null && typeof page.nextCursor !== 'string')
    throw new AgentRequestError('Invalid resource response.', 502);
  return page as Page;
}

export function ResourceBrowser({ active, onExpired }: { active: boolean; onExpired: (error: AgentRequestError) => void }) {
  const [type, setType] = useState<Filter>('ALL');
  const [items, setItems] = useState<Resource[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    setBusy(true); setError(''); setItems([]); setCursor(null);
    void readResources(type).then((page) => {
      if (mounted) { setItems(page.items); setCursor(page.nextCursor); }
    }).catch((cause: AgentRequestError) => {
      if (mounted) { setError(cause.message); if (cause.status === 401) onExpired(cause); }
    }).finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [active, type]);

  async function more() {
    if (!cursor || busy) return;
    setBusy(true); setError('');
    try {
      const page = await readResources(type, cursor);
      setItems((previous) => [...previous, ...page.items]); setCursor(page.nextCursor);
    } catch (cause) {
      const problem = cause as AgentRequestError;
      setError(problem.message); if (problem.status === 401) onExpired(problem);
    } finally { setBusy(false); }
  }

  return <section className="p3-card" aria-label="Synthetic resource inventory">
    <div className="p3-card-head"><div><p className="p3-eyebrow">READ ONLY</p><h2>Fictional resource pool</h2>
      <p>Full fictional SIM and mobile number identifiers are shown for this PoC. Allocation is handled by Core CRM.</p></div></div>
    <label className="p3-resource-filter">Resource type <select value={type} onChange={(event) => setType(event.target.value as Filter)}>
      <option value="ALL">All</option><option value="SIM">SIM</option><option value="MSISDN">Number</option>
    </select></label>
    {error && <p role="alert">{error}</p>}
    {busy && items.length === 0 && <p>Loading resources…</p>}
    {!busy && items.length === 0 && !error && <p>No resources match this filter.</p>}
    <ul className="p3-order-list">{items.map((item) => <li key={item.resourceRef}>
      <strong>{item.syntheticIdentifier}</strong><span>{item.resourceRef} · {item.status}</span>
    </li>)}</ul>
    {cursor && <button type="button" className="p3-secondary" disabled={busy} onClick={() => void more()}>Load more</button>}
  </section>;
}
