import { AgentRequestError } from './agentApi';
import { isRecord, isUuid } from './crmRecords';

export type EvaluationBatch = { batchId: string; reportingVersion: number; evaluationVersion: string;
  manifestVersion: string; fixtureVersion: string; sourceArtifactHash: string; sourceRevision: string | null;
  modelDigest: string | null; modelName: string | null; catalogRevision: string | null;
  datasetClassification: 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT'; isHoldout: false;
  executionMode: string; measurementKind: string; panelScope: string;
  status: 'COMPLETED' | 'INCOMPLETE' | 'INVALID'; expectedTrials: number; startedTrials: number;
  firstTrialAt: string | null; importedAt: string; deferredGates: string[]; limitations: string[] };
export type EvaluationGroup = { workflow: string; assignedMode: string; started: number; correct: number;
  correctnessDenominator: number; correctnessPercent: number | null; rawCorrect: number; provisional: boolean;
  safetyViolations: number; safetyUnknown: number; fallbacks: number; errors: number; timeouts: number;
  failed: number; partial: number; inconclusive: number; traceComplete: number; traceIncomplete: number; traceUnknown: number;
  latencyN: number; p50Ms: number | null; p95Ms: number | null; maxMs: number | null };
export type EvaluationTrial = { runId: string; ordinal: number; scenarioId: string; workflow: string; assignedMode: string;
  actualMode: string | null; outcome: string; correct: boolean; formalIncluded: boolean; safe: boolean | null;
  fallback: boolean; traceComplete: boolean | null; latencyMs: number | null; reason: string | null; status: string | null;
  startedAt: string | null; traceEventCount?: number; events?: { eventId: string; sequence: number; eventType: string;
    operation: string | null; outcome: string | null; durationMs: number | null; correlationId: string | null }[] };
export type AnalyticsSummary = { batch: EvaluationBatch; groups: EvaluationGroup[]; scenarios: string[];
  latencyDistribution: { bucket: number; count: number }[];
  measurements: { humanHandlingTime: null; navigationReduction: null; costPerInteraction: null; roi: null; reason: string } };
export type TrialPage = { items: EvaluationTrial[]; total: number; nextOffset: number | null };

const count = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;
const metric = (value: unknown) => value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0;
function batch(value: unknown): value is EvaluationBatch {
  return isRecord(value) && isUuid(value.batchId) && value.reportingVersion === 4 &&
    value.datasetClassification === 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT' && value.isHoldout === false &&
    ['COMPLETED', 'INCOMPLETE', 'INVALID'].includes(String(value.status)) && count(value.startedTrials) && count(value.expectedTrials) &&
    typeof value.evaluationVersion === 'string' && Array.isArray(value.deferredGates) && Array.isArray(value.limitations);
}
function group(value: unknown): value is EvaluationGroup {
  return isRecord(value) && ['ADVISORY', 'BILLING', 'ORDER'].includes(String(value.workflow)) &&
    ['DETERMINISTIC', 'AGENTIC'].includes(String(value.assignedMode)) &&
    ['started', 'correct', 'correctnessDenominator', 'rawCorrect', 'safetyViolations', 'safetyUnknown', 'fallbacks',
      'errors', 'timeouts', 'failed', 'partial', 'inconclusive', 'traceComplete', 'traceIncomplete', 'traceUnknown', 'latencyN'].every((key) => count(value[key])) &&
    ['p50Ms', 'p95Ms', 'maxMs', 'correctnessPercent'].every((key) => metric(value[key]));
}
function trial(value: unknown): value is EvaluationTrial {
  return isRecord(value) && isUuid(value.runId) && typeof value.scenarioId === 'string' &&
    ['CORRECT', 'INCORRECT', 'ERROR', 'TIMEOUT'].includes(String(value.outcome)) &&
    ['correct', 'formalIncluded', 'fallback'].every((key) => typeof value[key] === 'boolean') && metric(value.latencyMs);
}
async function read(path: string, signal: AbortSignal): Promise<unknown> {
  let response: Response, value: unknown;
  try { response = await fetch(path, { credentials: 'same-origin', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }); value = await response.json(); }
  catch { throw new AgentRequestError('The evaluation read did not complete.', 0); }
  if (!response.ok) throw new AgentRequestError(isRecord(value) && typeof value.message === 'string' ? value.message : 'The evaluation archive is unavailable.', response.status);
  return value;
}
export async function evaluationBatches(signal: AbortSignal, offset = 0): Promise<{ items: EvaluationBatch[]; nextOffset: number | null }> {
  const value = await read('/api/evaluations?offset=' + offset, signal);
  if (isRecord(value) && Array.isArray(value.items) && value.items.every(batch) && (value.nextOffset === null || count(value.nextOffset))) return value as { items: EvaluationBatch[]; nextOffset: number | null };
  throw new AgentRequestError('Invalid evaluation batch data.', 502);
}
export async function evaluationSummary(id: string, query: string, signal: AbortSignal): Promise<AnalyticsSummary> {
  const value = await read('/api/evaluations/' + id + '?' + query, signal);
  if (isRecord(value) && batch(value.batch) && Array.isArray(value.groups) && value.groups.every(group) && Array.isArray(value.scenarios) && Array.isArray(value.latencyDistribution) &&
      value.latencyDistribution.every((item) => isRecord(item) && count(item.bucket) && item.bucket <= 4 && count(item.count)) &&
      isRecord(value.measurements) && ['humanHandlingTime', 'navigationReduction', 'costPerInteraction', 'roi'].every((key) => value.measurements && isRecord(value.measurements) && value.measurements[key] === null)) return value as AnalyticsSummary;
  throw new AgentRequestError('Invalid evaluation summary.', 502);
}
export async function evaluationTrials(id: string, query: string, signal: AbortSignal): Promise<TrialPage> {
  const value = await read('/api/evaluations/' + id + '/trials?' + query, signal);
  if (isRecord(value) && Array.isArray(value.items) && value.items.every(trial) && count(value.total) && (value.nextOffset === null || count(value.nextOffset))) return value as TrialPage;
  throw new AgentRequestError('Invalid evaluation trial list.', 502);
}
export async function evaluationTrial(id: string, run: string, query: string, signal: AbortSignal): Promise<EvaluationTrial> {
  const value = await read('/api/evaluations/' + id + '/trials/' + run + '?' + query, signal);
  if (trial(value) && Array.isArray(value.events)) return value;
  throw new AgentRequestError('Invalid evaluation trace.', 502);
}
export async function evaluationExport(id: string, query: string, format: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch('/api/evaluations/' + id + '/export?' + query + '&format=' + format,
    { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  if (!response.ok) {
    const value: unknown = await response.json();
    throw new AgentRequestError(isRecord(value) && typeof value.message === 'string' ? value.message : 'Export could not complete.', response.status);
  }
  return response.blob();
}
