import { AgentRequestError } from './agentApi';
import { isCandidate, type Candidate, type Needs } from './commercialApi';
import { isRecord, isUuid } from './crmRecords';

export type AdvisorResult = { runId: string; version: number; contextVersion: number;
  status: 'NEEDS_CLARIFICATION' | 'READY_TO_MATCH' | 'RECOMMENDED' | 'NO_MATCH' | 'PARTIAL' | 'INCONCLUSIVE';
  reason: string; needs: Record<string, unknown>; question: string | null; candidates: Candidate[];
  recommendedCandidateRef: string | null; reasonCodes: string[];
  evidence: { catalogRevision: string | null; needsVersion: number };
  executionMode: 'AI_ASSISTED' | 'DETERMINISTIC' | 'MANUAL_FALLBACK'; correlationId: string };

export function isAdvisorResult(value: unknown): value is AdvisorResult {
  return isRecord(value) && isUuid(value.runId) && Number.isSafeInteger(value.version) &&
    Number.isSafeInteger(value.contextVersion) &&
    ['NEEDS_CLARIFICATION', 'READY_TO_MATCH', 'RECOMMENDED', 'NO_MATCH', 'PARTIAL', 'INCONCLUSIVE'].includes(String(value.status)) &&
    typeof value.reason === 'string' && isRecord(value.needs) &&
    (value.question === null || typeof value.question === 'string') &&
    Array.isArray(value.candidates) && value.candidates.every(isCandidate) &&
    (value.recommendedCandidateRef === null || typeof value.recommendedCandidateRef === 'string') &&
    Array.isArray(value.reasonCodes) && value.reasonCodes.every((code) => typeof code === 'string') &&
    isRecord(value.evidence) && (value.evidence.catalogRevision === null || typeof value.evidence.catalogRevision === 'string') &&
    Number.isSafeInteger(value.evidence.needsVersion) &&
    ['AI_ASSISTED', 'DETERMINISTIC', 'MANUAL_FALLBACK'].includes(String(value.executionMode)) &&
    typeof value.correlationId === 'string' &&
    (value.status !== 'RECOMMENDED' || value.candidates.length > 0 &&
      value.recommendedCandidateRef === (value.candidates[0] as Candidate).candidateRef);
}

async function request(path: string, method: 'GET' | 'POST', body?: object, signal?: AbortSignal): Promise<AdvisorResult> {
  let response: Response; let value: unknown;
  try {
    response = await fetch('/api/product-advisories' + path, { method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35000)]) : AbortSignal.timeout(35000) });
    value = await response.json();
  } catch { throw new AgentRequestError('The Advisor request did not complete.', 0); }
  if (!response.ok) {
    const error = isRecord(value) ? value : {};
    throw new AgentRequestError(typeof error.message === 'string' ? error.message : 'The Advisor request failed.',
      response.status, typeof error.code === 'string' ? error.code : undefined,
      response.headers.get('X-Correlation-Id') ?? undefined);
  }
  if (!isAdvisorResult(value)) throw new AgentRequestError('The Advisor returned invalid data.', 502);
  return value;
}

export const startAdvisor = (contextVersion: number, input: { message: string } | { needs: Omit<Needs, 'version'> },
  signal?: AbortSignal) => request('', 'POST', { contextVersion, ...input }, signal);
export const readAdvisor = (runId: string, signal?: AbortSignal) => request('/' + encodeURIComponent(runId), 'GET', undefined, signal);
export const answerAdvisor = (runId: string, version: number, contextVersion: number,
  input: { message: string } | { needsPatch: Omit<Needs, 'version'> }, signal?: AbortSignal) =>
  request('/' + encodeURIComponent(runId) + '/answers', 'POST', { version, contextVersion, ...input }, signal);
export const recommendAdvisor = (runId: string, version: number, contextVersion: number, signal?: AbortSignal) =>
  request('/' + encodeURIComponent(runId) + '/recommend', 'POST', { version, contextVersion }, signal);
