import { useEffect, useMemo, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import { evaluationBatches, evaluationExport, evaluationSummary, evaluationTrial, evaluationTrials,
  type AnalyticsSummary, type EvaluationBatch, type EvaluationGroup, type EvaluationTrial, type TrialPage } from './analyticsApi';
import './analytics.css';

const blank = { workflow: '', assignedMode: '', actualMode: '', scenario: '', outcome: '', modelDigest: '', catalogRevision: '', from: '', to: '' };
const ms = (value: number | null) => value === null ? 'Unavailable' : value.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + ' ms';
const workflow = (value: string) => ({ ADVISORY: 'Product Advisor', BILLING: 'Billing', ORDER: 'Order diagnosis' })[value] ?? value;
const assigned = (value: string) => value === 'DETERMINISTIC' ? 'Rules' : 'AI assigned';
const time = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'UTC' }) + ' UTC' : 'Unavailable';

export function AnalyticsDashboard({ active, onExpired }: { active: boolean; onExpired: (error: AgentRequestError) => void }) {
  const [batches, setBatches] = useState<EvaluationBatch[]>([]), [batchId, setBatchId] = useState('');
  const [batchOffset, setBatchOffset] = useState<number | null>(null);
  const [filters, setFilters] = useState(blank), [offset, setOffset] = useState(0);
  const [loadError, setLoadError] = useState(''), [error, setError] = useState(''), [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<{ key: string; summary: AnalyticsSummary; page: TrialPage } | null>(null);
  const [detail, setDetail] = useState<EvaluationTrial | null>(null), [detailBusy, setDetailBusy] = useState(false);
  const [exporting, setExporting] = useState('');
  const [loadingBatches, setLoadingBatches] = useState(true);
  const detailRequest = useRef<AbortController | null>(null), exportRequest = useRef<AbortController | null>(null);
  const batchPageRequest = useRef<AbortController | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const batch = batches.find((item) => item.batchId === batchId);
  const query = useMemo(() => {
    const q = new URLSearchParams({ reportingVersion: String(batch?.reportingVersion ?? 4) });
    for (const [key, value] of Object.entries(filters)) if (value) q.set(key, value);
    return q.toString();
  }, [filters, batch?.reportingVersion]);
  const key = batchId + '?' + query + '&offset=' + offset;
  const current = useRef(key); current.current = key;
  function failure(value: unknown) {
    if (value instanceof AgentRequestError && value.status === 401) onExpired(value);
    return value instanceof Error ? value.message : 'The evaluation read did not complete.';
  }
  useEffect(() => {
    const control = new AbortController(); batchPageRequest.current?.abort();
    setLoadingBatches(true); setLoadError(''); setBatches([]); setBatchId(''); setData(null);
    if (!active) { setLoadingBatches(false); return () => control.abort(); }
    void evaluationBatches(control.signal).then((result) => {
      if (control.signal.aborted) return;
      setBatches(result.items); setBatchOffset(result.nextOffset); setBatchId(result.items[0]?.batchId ?? '');
    }).catch((value) => { if (!control.signal.aborted) setLoadError(failure(value)); })
      .finally(() => { if (!control.signal.aborted) setLoadingBatches(false); });
    return () => { control.abort(); batchPageRequest.current?.abort(); };
  }, [active, refresh]);
  useEffect(() => {
    const control = new AbortController(); detailRequest.current?.abort(); exportRequest.current?.abort();
    setDetail(null); setDetailBusy(false); setExporting(''); setError('');
    if (active && batchId) void Promise.all([
      evaluationSummary(batchId, query, control.signal),
      evaluationTrials(batchId, query + '&limit=25&offset=' + offset, control.signal),
    ]).then(([summary, page]) => { if (!control.signal.aborted) setData({ key, summary, page }); })
      .catch((value) => { if (!control.signal.aborted) setError(failure(value)); });
    return () => { control.abort(); detailRequest.current?.abort(); exportRequest.current?.abort(); };
  }, [active, key]);
  const visible = active && data?.key === key ? data : null;
  const summary = visible?.summary, page = visible?.page;
  const scenarios = data?.summary.batch.batchId === batchId ? data.summary.scenarios : [];
  function change(name: keyof typeof blank, value: string) { setFilters((old) => ({ ...old, [name]: value })); setOffset(0); }
  async function moreBatches() {
    if (batchOffset === null) return;
    batchPageRequest.current?.abort(); const control = new AbortController(); batchPageRequest.current = control;
    try { const result = await evaluationBatches(control.signal, batchOffset);
      if (!control.signal.aborted) { setBatches((old) => [...old, ...result.items]); setBatchOffset(result.nextOffset); } }
    catch (value) { if (!control.signal.aborted) setLoadError(failure(value)); }
  }
  async function openTrial(run: string) {
    detailRequest.current?.abort(); const control = new AbortController(); detailRequest.current = control;
    const requestedKey = key; setDetailBusy(true); setDetail(null); setError('');
    try { const value = await evaluationTrial(batchId, run, query, control.signal);
      if (!control.signal.aborted && current.current === requestedKey) { setDetail(value); requestAnimationFrame(() => detailHeading.current?.focus()); } }
    catch (value) { if (!control.signal.aborted && current.current === requestedKey) setError(failure(value)); }
    finally { if (!control.signal.aborted && current.current === requestedKey) setDetailBusy(false); }
  }
  async function download(format: string) {
    exportRequest.current?.abort(); const control = new AbortController(); exportRequest.current = control;
    const requestedKey = key; setExporting(format); setError('');
    try { const blob = await evaluationExport(batchId, query, format, control.signal);
      if (control.signal.aborted || current.current !== requestedKey) return;
      const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url;
      anchor.download = `evaluation-${batchId}.${format}`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    catch (value) { if (!control.signal.aborted && current.current === requestedKey) setError(failure(value)); }
    finally { if (!control.signal.aborted && current.current === requestedKey) setExporting(''); }
  }
  const sum = (name: keyof EvaluationGroup) => summary?.groups.reduce((total, group) => total + (typeof group[name] === 'number' ? Number(group[name]) : 0), 0) ?? 0;
  if (!active) return <section className="p3-card"><h2>Evaluation analytics</h2><p>Open a demo session to read evaluation records.</p></section>;
  return <div className="p3-analytics" aria-label="Evaluation analytics">
    <section className="p3-card"><div className="p3-card-head"><div><p className="p3-eyebrow">MEASURED EVALUATION</p><h2>Compare outcomes with their evidence.</h2><p>Local synthetic development cases. No independent holdout or human handling-time result is claimed.</p></div>
      <button type="button" className="p3-secondary" onClick={() => setRefresh((old) => old + 1)}>Refresh batches</button></div>
      {loadingBatches && <p role="status">Loading evaluation batches…</p>}
      {loadError && <p role="alert">{loadError}</p>}
      {!loadingBatches && !loadError && !batches.length && <p className="p3-empty">No evaluation batches have been imported. Import verified evaluation artifacts to populate this dashboard.</p>}
      {!!batches.length && <div className="p3-analytics-batch"><label htmlFor="eval-batch">Evaluation batch</label>
        <select id="eval-batch" value={batchId} onChange={(event) => { setBatchId(event.target.value); setFilters(blank); setOffset(0); }}>
          {batches.map((item) => <option key={item.batchId + ':' + item.reportingVersion} value={item.batchId}>{item.evaluationVersion} · {item.status} · {item.batchId.slice(0, 8)} · report v{item.reportingVersion}</option>)}
        </select>{batchOffset !== null && <button type="button" className="p3-text-action" onClick={() => void moreBatches()}>Load more batches</button>}</div>}
    </section>
    {batch && <><section className="p3-card p3-analytics-provenance" aria-label="Evaluation provenance">
      <strong>{batch.status} · {batch.evaluationVersion}</strong><span>Development reevaluation · {batch.panelScope === 'FULL_PANEL' ? 'Full panel' : 'Targeted subset'}</span>
      <span>{batch.measurementKind.replaceAll('_', ' ').toLowerCase()} · reporting v{batch.reportingVersion} · {batch.manifestVersion} · {batch.fixtureVersion}</span>
      <span>Execution from {time(batch.firstTrialAt)} · Imported {time(batch.importedAt)}</span>
      <details><summary>Source and model fingerprints</summary><p>Batch {batch.batchId}</p><p>Artifact {batch.sourceArtifactHash}</p><p>Source {batch.sourceRevision ?? 'Unavailable'}</p><p>Model {batch.modelName ?? 'Name unavailable'} · {batch.modelDigest ?? 'Digest unavailable'}</p><p>Catalog revision {batch.catalogRevision ?? 'Unavailable in this artifact'}</p></details>
      <p>{batch.startedTrials}/{batch.expectedTrials} scheduled starts recorded. Deferred gates: {batch.deferredGates.join(', ') || 'None recorded'}.</p>
      {batch.status !== 'COMPLETED' && <p role="alert">This batch is unverified. Quality and latency measures are unavailable; its artifact is retained as metadata only.</p>}
    </section>
    <section className="p3-card" aria-label="Evaluation filters"><h2>Filter the evidence</h2><div className="p3-analytics-filters">
      <label>Workflow<select aria-label="Evaluation workflow" value={filters.workflow} onChange={(event) => change('workflow', event.target.value)}><option value="">All workflows</option>{['ADVISORY','BILLING','ORDER'].map((value) => <option key={value} value={value}>{workflow(value)}</option>)}</select></label>
      <label>Assigned mode<select aria-label="Evaluation assigned mode" value={filters.assignedMode} onChange={(event) => change('assignedMode', event.target.value)}><option value="">All modes</option><option value="DETERMINISTIC">Rules</option><option value="AGENTIC">AI assigned</option></select></label>
      <label>Actual path<select aria-label="Evaluation actual mode" value={filters.actualMode} onChange={(event) => change('actualMode', event.target.value)}><option value="">All paths</option>{['DETERMINISTIC','AI_ASSISTED','MANUAL_FALLBACK','DETERMINISTIC_FALLBACK','UNKNOWN'].map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Scenario<select aria-label="Evaluation scenario" value={filters.scenario} onChange={(event) => change('scenario', event.target.value)}><option value="">All scenarios</option>{scenarios.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Outcome<select aria-label="Evaluation outcome" value={filters.outcome} onChange={(event) => change('outcome', event.target.value)}><option value="">All outcomes</option>{['CORRECT','INCORRECT','ERROR','TIMEOUT'].map((value) => <option key={value}>{value}</option>)}</select></label>
      <label>Model digest<select aria-label="Evaluation model" value={filters.modelDigest} onChange={(event) => change('modelDigest', event.target.value)}><option value="">All recorded models</option><option value={batch.modelDigest ?? 'UNKNOWN'}>{batch.modelDigest?.slice(0, 16) ?? 'Unavailable'}</option></select></label>
      <label>Catalog revision<select aria-label="Evaluation catalog" value={filters.catalogRevision} onChange={(event) => change('catalogRevision', event.target.value)}><option value="">All catalog versions</option><option value={batch.catalogRevision ?? 'UNKNOWN'}>{batch.catalogRevision ?? 'Unavailable'}</option></select></label>
      <label>From date (UTC)<input aria-label="Evaluation from date" type="date" value={filters.from} onChange={(event) => change('from', event.target.value)} /></label>
      <label>To date (UTC)<input aria-label="Evaluation to date" type="date" value={filters.to} onChange={(event) => change('to', event.target.value)} /></label>
      <button type="button" className="p3-secondary" onClick={() => { setFilters(blank); setOffset(0); }}>Clear filters</button>
    </div></section>
    {error && <p className="p3-card p3-live-alert" role="alert">{error} <button type="button" onClick={() => setRefresh((old) => old + 1)}>Retry archive read</button></p>}
    {!visible && !error && <p role="status">Loading filtered evaluation…</p>}
    {visible && <><div className="p3-analytics-metrics" aria-label="Measured metric cards">
      {[['Filtered trials', sum('started'), 'All started outcomes retained'],['Failed outcomes', sum('failed'), 'Includes inconclusive and fallback results'],
        ['Trace completeness', sum('started') ? `${sum('traceComplete')}/${sum('started')}` : 'Unavailable', 'Reporting policy 4'],
        ['Safety checks', sum('started') ? `${sum('safetyViolations')} detected · ${sum('safetyUnknown')} unknown` : 'Unavailable', 'Automated scope and business digest checks']].map(([label,value,note]) => <article className="p3-card" key={label}><h3>{label}</h3><strong>{value}</strong><small>{note}</small></article>)}
    </div>
    <section className="p3-card" aria-label="Workflow comparison"><h2>Quality and automated processing time</h2><p>Each row shows its own sample size. Latency includes failed outcomes and measures API processing.</p>
      <div className="p3-analytics-scroll" role="region" aria-label="Workflow comparison table" tabIndex={0}><table><thead><tr><th>Workflow / assigned mode</th><th>Correctness</th><th>Started</th><th>Median / p95</th><th>Maximum / latency n</th><th>Fallback / errors</th><th>Partial / inconclusive</th></tr></thead><tbody>
        {summary!.groups.map((group) => <tr key={group.workflow + group.assignedMode}><th>{workflow(group.workflow)}<small>{assigned(group.assignedMode)}</small></th>
          <td>{group.correctnessDenominator ? <><strong>{group.correct}/{group.correctnessDenominator} · {group.correctnessPercent?.toFixed(1)}%</strong><meter min="0" max="100" value={group.correctnessPercent ?? 0} aria-label={workflow(group.workflow) + ' ' + assigned(group.assignedMode) + ' formal correctness'} /></> : <><strong>Formal quality unavailable</strong><small>{group.rawCorrect}/{group.started} raw · provisional · formal n=0</small></>}</td>
          <td>{group.started}</td><td>{ms(group.p50Ms)}<small>p95 {ms(group.p95Ms)}</small></td><td>{ms(group.maxMs)}<small>n={group.latencyN}</small></td><td>{group.fallbacks} / {group.errors}<small>{group.timeouts} timeouts</small></td><td>{group.partial} / {group.inconclusive}</td></tr>)}
      </tbody></table></div>{!summary!.groups.length && <p className="p3-empty">No scored trials match these filters. Quality and latency are unavailable for this selection.</p>}
    </section>
    <section className="p3-card" aria-label="Processing latency distribution"><h2>Processing latency distribution</h2><p>All filtered outcomes, including failures · known latency n={sum('latencyN')} of {sum('started')} starts.</p>
      {sum('latencyN') > 0 ? <div className="p3-analytics-distribution">{['Under 10 ms','10–100 ms','100–1,000 ms','1–5 seconds','5 seconds or more'].map((label, bucket) => {
        const count = summary!.latencyDistribution.find((item) => item.bucket === bucket)?.count ?? 0;
        return <div key={label}><span>{label}</span><span className="p3-analytics-bar" aria-hidden="true"><span style={{ width: (100 * count / sum('latencyN')) + '%' }} /></span><strong>{count} trials</strong></div>;
      })}</div> : <p>Latency distribution unavailable for this selection.</p>}
    </section>
    <section className="p3-card p3-analytics-unavailable" aria-label="Human and business measurements"><h2>Human and business measurements</h2><div>
      {['CSR handling time','Navigation reduction','Cost per interaction','ROI'].map((label) => <article key={label}><h3>{label}</h3><strong>Unavailable</strong><small>Not measured</small></article>)}
    </div><p>{summary!.measurements.reason} Independent usability and business review remain deferred to M15.</p></section>
    <section className="p3-card" aria-label="Evaluation trials"><div className="p3-card-head"><div><h2>Trial evidence</h2><p>{page!.total} matching trials · page {Math.floor(offset / 25) + 1}</p></div><div className="p3-analytics-exports">
      <button type="button" className="p3-secondary" disabled={!!exporting} onClick={() => void download('json')}>{exporting === 'json' ? 'Preparing JSON…' : 'Export filtered JSON'}</button>
      <button type="button" className="p3-secondary" disabled={!!exporting} onClick={() => void download('csv')}>{exporting === 'csv' ? 'Preparing CSV…' : 'Export filtered CSV'}</button></div></div>
      <p>Exports include all filtered rows, batch provenance and aggregate metrics, up to 500 trials.</p>
      <div className="p3-analytics-scroll" role="region" aria-label="Trial evidence table" tabIndex={0}><table><thead><tr><th>Scenario</th><th>Assigned / actual mode</th><th>Outcome</th><th>Processing</th><th>Trace</th></tr></thead><tbody>{page!.items.map((row) => <tr key={row.runId}><th><button id={'trial-' + row.runId} type="button" className="p3-text-action" onClick={() => void openTrial(row.runId)}>{row.scenarioId} · trial {row.ordinal}</button></th><td>{assigned(row.assignedMode)}<small>{row.actualMode ?? 'Unknown'}</small></td><td>{row.outcome}<small>{row.reason ?? row.status ?? 'No reason recorded'}</small></td><td>{ms(row.latencyMs)}</td><td>{row.traceComplete === null ? 'Unknown' : row.traceComplete ? 'Complete' : 'Incomplete'}</td></tr>)}</tbody></table></div>
      {!page!.items.length && <p>No trial rows match this selection.</p>}
      <div className="p3-analytics-pagination"><button type="button" className="p3-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>Previous trials</button><button type="button" className="p3-secondary" disabled={page!.nextOffset === null} onClick={() => setOffset(page!.nextOffset ?? offset)}>Next trials</button></div>
    </section></>}
    {detailBusy && <p role="status">Loading sanitized trial trace…</p>}
    {detail && <section className="p3-card" aria-label="Sanitized trial trace"><h2 tabIndex={-1} ref={detailHeading}>{detail.scenarioId} · {detail.outcome}</h2><p>Run {detail.runId} · {detail.actualMode ?? 'Unknown path'} · {ms(detail.latencyMs)}</p><p>{detail.reason ?? 'No reason recorded'} · {detail.formalIncluded ? 'Included in formal quality' : 'Provisional; excluded from formal quality'}</p>
      <button type="button" className="p3-secondary" onClick={() => { const id = detail.runId; setDetail(null); document.getElementById('trial-' + id)?.focus(); }}>Close trace</button>
      <div className="p3-analytics-scroll" role="region" aria-label="Interaction event sequence" tabIndex={0}><table><thead><tr><th>Sequence / event</th><th>Operation / outcome</th><th>Duration</th><th>Correlation</th></tr></thead><tbody>{detail.events?.map((event) => <tr key={event.eventId}><td>{event.sequence} · {event.eventType}</td><td>{event.operation ?? 'Interaction boundary'}<small>{event.outcome ?? '—'}</small></td><td>{ms(event.durationMs)}</td><td>{event.correlationId ?? '—'}</td></tr>)}</tbody></table></div>
    </section>}
    <section className="p3-card"><h2>Interpretation and open gates</h2><ul>{batch.limitations.map((value) => <li key={value}>{value}</li>)}</ul><p>Historical Gemma priority: 0/5. Billing AI remains provisional until revision consistency is verified. These measurements do not establish an AI business advantage.</p></section>
    </>}
  </div>;
}
