import { useEffect, useRef, useState } from 'react';
import { AgentRequestError } from './agentApi';
import { getOrder, type OrderDetail } from './orderApi';
import { getOrderDiagnosis, restartOrderDiagnosis, startOrderDiagnosis,
  type DiagnosisMode, type OrderDiagnosis } from './orderInvestigationApi';
import type { WorkspaceContext } from './workspaceApi';

type Props = { detail: OrderDetail; workspace: WorkspaceContext | null; active: boolean;
  onOrderRefresh: (detail: OrderDetail) => void; onExpired: (error: AgentRequestError) => void };

const actions: Record<OrderDiagnosis['suggestedAction'], string> = {
  REFER_RESOURCE_TEAM: 'Refer the recorded resource issue to the resource support team.',
  REFER_ORDER_SUPPORT: 'Refer this order and its evidence to order support.',
  REFER_TECHNICAL_SUPPORT: 'Refer the recorded technical failure to technical support.',
  NONE: 'No support referral is suggested from the current evidence.',
};

export function OrderDiagnosisPanel({ detail, workspace, active, onOrderRefresh, onExpired }: Props) {
  const [run, setRun] = useState<OrderDiagnosis | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<AgentRequestError | null>(null);
  const [serverStale, setServerStale] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const epoch = useRef(0);
  const scope = `${detail.id}:${workspace?.customer?.id ?? ''}:${workspace?.account?.id ?? ''}:${workspace?.contextVersion ?? -1}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const currentRevision = useRef(detail.version);
  currentRevision.current = detail.version;

  useEffect(() => {
    controller.current?.abort();
    epoch.current += 1;
    setRun(null); setError(null); setBusy(''); setServerStale(false);
    return () => { controller.current?.abort(); epoch.current += 1; };
  }, [scope]);

  const scoped = active && workspace?.customer?.id === detail.customerId &&
    workspace.account?.id === detail.accountId;
  const stale = serverStale || !!run && run.orderRevision !== detail.version;
  const visible = run && !stale ? run : null;

  function begin(label: string) {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    epoch.current += 1;
    setBusy(label); setError(null);
    return { next, requestEpoch: epoch.current, requestScope: scope };
  }
  function current(requestEpoch: number, requestScope: string, signal: AbortSignal) {
    return !signal.aborted && epoch.current === requestEpoch && currentScope.current === requestScope;
  }
  function fail(cause: unknown, requestEpoch: number, requestScope: string, signal: AbortSignal) {
    if (!current(requestEpoch, requestScope, signal)) return;
    const problem = cause instanceof AgentRequestError ? cause : new AgentRequestError('Diagnosis could not complete.', 0);
    if (problem.code === 'STALE_ORDER') setServerStale(true);
    setError(problem);
    if (problem.status === 401) onExpired(problem);
  }

  async function start(mode: DiagnosisMode) {
    if (!scoped || busy) return;
    const revision = detail.version;
    const { next, requestEpoch, requestScope } = begin(mode === 'AGENTIC' ? 'Asking AI investigator' : 'Running rules diagnosis');
    try {
      const result = await startOrderDiagnosis(workspace.contextVersion, detail.id, mode, next.signal);
      if (!current(requestEpoch, requestScope, next.signal)) return;
      if (result.orderId !== detail.id || result.orderRevision !== currentRevision.current) {
        setServerStale(true);
        setError(new AgentRequestError('The order changed. Refresh it and restart diagnosis.', 409, 'STALE_ORDER'));
        return;
      }
      if (result.orderRevision !== revision) return;
      setRun(result); setServerStale(false);
    } catch (cause) { fail(cause, requestEpoch, requestScope, next.signal); }
    finally { if (current(requestEpoch, requestScope, next.signal)) setBusy(''); }
  }

  async function check() {
    if (!scoped || !run || busy) return;
    const { next, requestEpoch, requestScope } = begin('Checking diagnosis');
    try {
      const result = await getOrderDiagnosis(run.runId, next.signal);
      if (!current(requestEpoch, requestScope, next.signal)) return;
      if (result.orderId !== detail.id || result.orderRevision !== currentRevision.current) {
        setServerStale(true);
        setError(new AgentRequestError('The order changed. Refresh it and restart diagnosis.', 409, 'STALE_ORDER'));
      } else { setRun(result); setServerStale(false); }
    } catch (cause) { fail(cause, requestEpoch, requestScope, next.signal); }
    finally { if (current(requestEpoch, requestScope, next.signal)) setBusy(''); }
  }

  async function restart() {
    if (!scoped || !run || busy) return;
    const { next, requestEpoch, requestScope } = begin('Restarting diagnosis');
    try {
      const latest = await getOrder(detail.id);
      if (!current(requestEpoch, requestScope, next.signal)) return;
      if (latest.customerId !== detail.customerId || latest.accountId !== detail.accountId)
        throw new AgentRequestError('Order not found in this workspace.', 404, 'RESOURCE_NOT_FOUND');
      const result = await restartOrderDiagnosis(run, workspace.contextVersion, next.signal);
      if (!current(requestEpoch, requestScope, next.signal)) return;
      onOrderRefresh(latest);
      if (result.orderId !== detail.id || result.orderRevision !== latest.version) {
        setServerStale(true);
        setError(new AgentRequestError('The order changed again. Refresh and retry.', 409, 'STALE_ORDER'));
        return;
      }
      setRun(result); setServerStale(false);
    } catch (cause) { fail(cause, requestEpoch, requestScope, next.signal); }
    finally { if (current(requestEpoch, requestScope, next.signal)) setBusy(''); }
  }

  return <section className="p3-order-diagnosis" aria-label="Order investigation">
    <div className="p3-order-diagnosis-heading"><div><p className="p3-eyebrow">READ-ONLY DIAGNOSIS</p>
      <h3>Investigate order fallout</h3></div>
      <div className="p3-order-diagnosis-actions">
        <button type="button" className="p3-secondary" disabled={!scoped || !!busy}
          onClick={() => void start('DETERMINISTIC')}>Run rules diagnosis</button>
        <button type="button" className="p3-secondary" disabled={!scoped || !!busy}
          onClick={() => void start('AGENTIC')}>Ask AI investigator</button>
      </div></div>
    <p>Both modes use recorded order evidence. Suggested support steps are advice only; they do not change the order.</p>
    {!scoped && <p role="alert">Select this order’s customer and billing account to investigate it.</p>}
    {busy && <p role="status">{busy}…</p>}
    {error && <div className="p3-catalog-alert" role="alert">{error.message}
      {error.correlationId && <small>Reference: {error.correlationId}</small>}</div>}
    {stale && run && <div className="p3-catalog-alert" role="status">
      This diagnosis is stale. Refresh current evidence before using its findings.
      <button type="button" className="p3-secondary" disabled={!scoped || !!busy}
        onClick={() => void restart()}>Restart diagnosis</button></div>}
    {visible && <div className="p3-order-diagnosis-result" aria-live="polite">
      <p><strong>{visible.status.replaceAll('_', ' ')}</strong> · {visible.executionMode.replaceAll('_', ' ')}
        {' '}· order revision {visible.orderRevision}</p>
      {visible.executionMode === 'DETERMINISTIC_FALLBACK' && <p role="status">
        The AI result could not be verified. Showing the rules diagnosis.</p>}
      {visible.status === 'PARTIAL' && <p>Some recorded evidence is incomplete; unverified findings are marked below.</p>}
      {visible.status === 'INCONCLUSIVE' && <p>The available evidence does not establish a root blocker.</p>}
      {visible.status === 'NO_BLOCKER' && <p>No confirmed blocker is recorded for this order revision.</p>}
      {visible.findings.length > 0 && <><h4>Root blockers</h4><ol>{visible.findings.map((finding) =>
        <li key={finding.evidenceRef}><strong>{finding.reasonCode.replaceAll('_', ' ')}</strong>
          {' '}· {finding.taskKey} · {finding.verified ? 'Verified' : 'Unverified'}
          <p>{finding.impact}</p><small>Evidence: {finding.evidenceRef}</small>
          {finding.downstreamWaiting.length > 0 && <small> · downstream waiting: {finding.downstreamWaiting.join(', ')}</small>}
        </li>)}</ol></>}
      <p><strong>Suggested next step:</strong> {actions[visible.suggestedAction]}</p>
      <button type="button" className="p3-secondary" disabled={!scoped || !!busy}
        onClick={() => void check()}>Check diagnosis currency</button>
    </div>}
  </section>;
}
