import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type DiagnosisMode = 'AGENTIC' | 'DETERMINISTIC';
export type DiagnosisFinding = { taskKey: string; reasonCode: string; evidenceRef: string;
  verified: boolean; impact: string; downstreamWaiting: string[] };
export type OrderDiagnosis = { runId: string; version: number; orderId: string; orderRef: string;
  orderRevision: number; mode: DiagnosisMode;
  executionMode: 'AI_ASSISTED' | 'DETERMINISTIC' | 'DETERMINISTIC_FALLBACK';
  status: 'EXPLAINED' | 'PARTIAL' | 'INCONCLUSIVE' | 'NO_BLOCKER';
  findings: DiagnosisFinding[];
  suggestedAction: 'REFER_RESOURCE_TEAM' | 'REFER_ORDER_SUPPORT' | 'REFER_TECHNICAL_SUPPORT' | 'NONE';
  evidenceComplete: boolean; modelCalls: number; crmReads: number; correlationId: string };

const path = '/api/order-investigations';

export function checked(value: unknown): OrderDiagnosis {
  if (isRecord(value) && isUuid(value.runId) && isUuid(value.orderId) &&
      Number.isSafeInteger(value.version) && Number(value.version) >= 1 &&
      Number.isSafeInteger(value.orderRevision) && Number(value.orderRevision) >= 1 &&
      typeof value.orderRef === 'string' && value.orderRef.startsWith('ORD-') &&
      (value.mode === 'AGENTIC' || value.mode === 'DETERMINISTIC') &&
      ['AI_ASSISTED', 'DETERMINISTIC', 'DETERMINISTIC_FALLBACK'].includes(String(value.executionMode)) &&
      ['EXPLAINED', 'PARTIAL', 'INCONCLUSIVE', 'NO_BLOCKER'].includes(String(value.status)) &&
      ['REFER_RESOURCE_TEAM', 'REFER_ORDER_SUPPORT', 'REFER_TECHNICAL_SUPPORT', 'NONE']
        .includes(String(value.suggestedAction)) &&
      typeof value.evidenceComplete === 'boolean' && typeof value.correlationId === 'string' &&
      Number.isSafeInteger(value.modelCalls) && Number.isSafeInteger(value.crmReads) &&
      Array.isArray(value.findings) && value.findings.length <= 32 && value.findings.every((item) =>
        isRecord(item) && typeof item.taskKey === 'string' && typeof item.reasonCode === 'string' &&
        typeof item.evidenceRef === 'string' && typeof item.verified === 'boolean' &&
        typeof item.impact === 'string' && Array.isArray(item.downstreamWaiting) &&
        item.downstreamWaiting.every((key) => typeof key === 'string'))) return value as OrderDiagnosis;
  throw new AgentRequestError('The order diagnosis returned invalid evidence.', 502);
}

async function request(url: string, method: 'GET' | 'POST', signal: AbortSignal,
  body?: object): Promise<OrderDiagnosis> {
  const timeout = AbortSignal.timeout(55000);
  const combined = AbortSignal.any([signal, timeout]);
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(url, { method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: combined });
    payload = await response.json();
  } catch {
    throw new AgentRequestError(timeout.aborted ? 'The order diagnosis timed out. Try the rules diagnosis.' :
      'Could not reach the CRM agent. Check the service and try again.', 0);
  }
  if (!response.ok) {
    const error = isRecord(payload) ? payload : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message :
      'The order diagnosis could not complete.', response.status,
    typeof error.code === 'string' ? error.code : undefined,
    response.headers.get('X-Correlation-Id') ?? undefined);
  }
  return checked(payload);
}

export function startOrderDiagnosis(contextVersion: number, orderId: string, mode: DiagnosisMode,
  signal: AbortSignal): Promise<OrderDiagnosis> {
  return request(path, 'POST', signal, { contextVersion, orderId, mode });
}

export function getOrderDiagnosis(runId: string, signal: AbortSignal): Promise<OrderDiagnosis> {
  return request(path + '/' + encodeURIComponent(runId), 'GET', signal);
}

export function restartOrderDiagnosis(run: OrderDiagnosis, contextVersion: number,
  signal: AbortSignal): Promise<OrderDiagnosis> {
  return request(path + '/' + encodeURIComponent(run.runId) + '/restart', 'POST', signal,
    { version: run.version, contextVersion });
}
