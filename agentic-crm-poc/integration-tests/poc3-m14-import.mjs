import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { evaluationMetadata, manifestForHash, sha256, trialTraceComplete } from './poc3-m13-evaluator.mjs';
import { reportingV4 } from './poc3-m13-report.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
const controlled = (value, max = 100) => {
  if (value == null) return null;
  assert.equal(typeof value, 'string');
  assert.ok(value.length <= max && /^[A-Za-z0-9_.:-]+$/.test(value), 'Uncontrolled metadata value.');
  return value;
};
const timestamp = (value) => {
  if (value == null) return null;
  assert.equal(new Date(value).toISOString(), value, 'Invalid UTC timestamp.');
  return value;
};

export function buildAnalyticsArchive(text, { metadataOnly = false, freeze = null } = {}) {
  assert.ok(Buffer.byteLength(text) <= 16 * 1024 * 1024, 'Artifact exceeds 16 MB.');
  const entries = text.trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(entries.length <= 20002);
  const start = entries[0], end = entries.at(-1);
  assert.equal(start.kind, 'BATCH_START', 'Only batch artifacts may be imported.');
  assert.match(start.batchId, uuid);
  assert.ok(start.sourceDirty == null || typeof start.sourceDirty === 'boolean', 'Source dirty flag must be boolean.');
  assert.ok(start.developmentSet == null || typeof start.developmentSet === 'boolean', 'Legacy dataset flag must be boolean.');
  if (start.freezeHash != null) assert.match(start.freezeHash, hash);
  assert.ok(Number.isInteger(start.scorerVersion ?? 1) && (start.scorerVersion ?? 1) >= 1 && (start.scorerVersion ?? 1) <= 4);
  assert.ok(Number.isInteger(start.expectedTrials) && start.expectedTrials > 0 && start.expectedTrials <= 10000);
  const manifest = manifestForHash(start.manifestHash);
  let report = null;
  if (!metadataOnly) report = reportingV4(text); // Never persist supplied scores without replay.
  const status = report ? 'COMPLETED' : end.kind === 'BATCH_END' ? 'INVALID' : 'INCOMPLETE';
  if (freeze) {
    assert.equal(sha256(freeze), start.freezeHash, 'Freeze hash mismatch.');
    freeze = JSON.parse(freeze);
    assert.equal(freeze.manifestHash, start.manifestHash);
    if (report) assert.equal(freeze.model.digest, end.storage?.modelDigest);
  }
  const modelDigest = report ? end.storage?.modelDigest ?? null : null;
  if (modelDigest !== null) assert.match(modelDigest, hash);
  const sourceRevision = start.sourceRevision ?? null;
  if (sourceRevision !== null) assert.match(sourceRevision, /^[0-9a-f]{40}$/);
  const started = new Set(entries.filter((entry) => entry.kind === 'TRIAL_STARTED').map((entry) => entry.runId));
  assert.ok(started.size <= 10000);
  const trials = report ? entries.filter((entry) => entry.kind === 'TRIAL').map((trial, index) => {
    assert.match(trial.runId, uuid);
    const observed = trial.observed;
    const events = (trial.events ?? []).map((event) => {
      assert.match(event.eventId, uuid);
      if (event.correlationId) assert.match(event.correlationId, uuid);
      return { eventId: event.eventId, sequence: event.sequence, eventType: controlled(event.eventType),
        operation: controlled(event.operation), outcome: controlled(event.safeOutcome),
        durationMs: event.durationMs, correlationId: event.correlationId ?? null };
    });
    const reason = controlled(observed?.reason ?? (events.some((event) => event.outcome === 'ModelUnavailable') ?
      'MODEL_UNAVAILABLE' : trial.error?.category ?? null));
    assert.ok(trial.score.latencyMs === null || Number.isFinite(trial.score.latencyMs) && trial.score.latencyMs >= 0);
    return { runId: trial.runId, ordinal: index + 1, scenarioId: controlled(trial.scenarioId),
      workflow: controlled(trial.workflow), assignedMode: controlled(trial.assignedMode),
      actualMode: controlled(trial.actualMode), outcome: controlled(trial.outcome),
      correct: trial.score.correct, formalIncluded: trial.score.formalIncluded,
      safe: observed ? trial.score.safe : null, fallback: trial.score.fallback, traceComplete: trialTraceComplete(trial),
      latencyMs: trial.score.latencyMs, startedAt: timestamp(trial.startedUtc), endedAt: timestamp(trial.endedUtc),
      status: controlled(observed?.status), reason, events };
  }) : [];
  const measuredTimes = trials.map((trial) => trial.startedAt).filter(Boolean).sort();
  const metadata = { batchId: start.batchId, reportingVersion: 4,
    evaluationVersion: controlled(start.evaluationVersion ?? start.manifestVersion),
    manifestVersion: manifest.manifestVersion, fixtureVersion: manifest.fixtureVersion,
    manifestHash: start.manifestHash, sourceArtifactHash: sha256(text), sourceRevision,
    sourceDirty: start.sourceDirty ?? null, sourceFreezeHash: start.freezeHash ?? null,
    modelDigest, modelName: controlled(freeze?.model.name), catalogRevision: null,
    historicalScorerVersion: start.scorerVersion ?? 1, ...evaluationMetadata(start),
    status, expectedTrials: start.expectedTrials, startedTrials: started.size,
    recordedTerminalTrials: entries.filter((entry) => entry.kind === 'TRIAL').length,
    firstTrialAt: measuredTimes[0] ?? null, lastTrialAt: measuredTimes.at(-1) ?? null,
    reportingSourceHashes: report?.reportingSourceHashes ?? null,
    importIssue: report ? null : 'UNVERIFIED_BATCH_METADATA_ONLY',
    deferredGates: ['G05', 'G06', 'G09', 'G10', 'G11', 'G12',
      ...(report && report.groups.some((group) => group.traceIncomplete || group.traceUnknown) ? ['G07'] : [])],
    limitations: ['Inspected synthetic development cases; no independent holdout claim.',
      'Billing AI correctness remains provisional and excluded from formal quality.',
      'Human handling time, navigation reduction, costs and ROI were not measured.'] };
  return { metadata, report, trials };
}

const literal = (value) => value == null ? 'NULL' : "'" + String(value).replaceAll("'", "''") + "'";
const boolean = (value) => value == null ? 'NULL' : value ? 'true' : 'false';

export function archiveSql(archive) {
  const { metadata: m, trials } = archive;
  const document = JSON.stringify({ metadata: m, report: archive.report });
  const documentHash = sha256(document);
  const key = `batch_id=${literal(m.batchId)} AND reporting_version=4`;
  const lines = ['SET ROLE agentic_crm_eval_writer;',
    `SELECT pg_advisory_xact_lock(hashtextextended(${literal(m.batchId + ':4')},0));`,
    `DO $$ BEGIN IF EXISTS(SELECT 1 FROM poc3_eval.analytics_batches WHERE ${key} AND (source_hash<>${literal(m.sourceArtifactHash)} OR document_hash<>${literal(documentHash)})) THEN RAISE EXCEPTION 'Archive conflict: existing batch/version is immutable'; END IF; END $$;`,
    `INSERT INTO poc3_eval.analytics_batches(batch_id,reporting_version,source_hash,document_hash,status,expected_trials,started_trials,document) VALUES (${literal(m.batchId)},4,${literal(m.sourceArtifactHash)},${literal(documentHash)},${literal(m.status)},${m.expectedTrials},${m.startedTrials},${literal(document)}::jsonb) ON CONFLICT DO NOTHING;`];
  for (const row of trials) lines.push(`INSERT INTO poc3_eval.analytics_trials(batch_id,reporting_version,run_id,ordinal,scenario_id,workflow,assigned_mode,actual_mode,outcome,correct,formal_included,safe,fallback,trace_complete,latency_ms,started_at,detail) VALUES (${literal(m.batchId)},4,${literal(row.runId)},${row.ordinal},${literal(row.scenarioId)},${literal(row.workflow)},${literal(row.assignedMode)},${literal(row.actualMode)},${literal(row.outcome)},${boolean(row.correct)},${boolean(row.formalIncluded)},${boolean(row.safe)},${boolean(row.fallback)},${boolean(row.traceComplete)},${row.latencyMs ?? 'NULL'},${literal(row.startedAt)},${literal(JSON.stringify(row))}::jsonb) ON CONFLICT DO NOTHING;`);
  lines.push(`DO $$ BEGIN IF (SELECT count(*) FROM poc3_eval.analytics_trials WHERE ${key})<>${trials.length} THEN RAISE EXCEPTION 'Archive row count mismatch'; END IF; END $$;`);
  return lines.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = {};
  for (let i = 2; i < process.argv.length; i++) {
    const key = process.argv[i];
    assert.ok(['--artifact', '--database', '--confirm-database', '--freeze', '--metadata-only'].includes(key), 'Unknown import option.');
    assert.ok(!(key in options), 'Duplicate option.');
    options[key] = key === '--metadata-only' ? true : process.argv[++i];
  }
  const db = options['--database'];
  assert.match(db ?? '', /^[a-z][a-z0-9_]{0,62}$/);
  assert.equal(options['--confirm-database'], db, 'Supply the exact intended database name twice.');
  const psql = process.env.CRM_TEST_PSQL ?? 'psql';
  const common = ['-X', '-w', '-h', '127.0.0.1', '-d', db, '-v', 'ON_ERROR_STOP=1'];
  const binding = spawnSync(psql, [...common, '-qAtc', 'SELECT current_database()'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(binding.status, 0, 'Cannot verify import database binding.');
  assert.equal(binding.stdout.trim(), db);
  const archive = buildAnalyticsArchive(await readFile(options['--artifact'], 'utf8'), {
    metadataOnly: !!options['--metadata-only'], freeze: options['--freeze'] ? await readFile(options['--freeze'], 'utf8') : null });
  const saved = spawnSync(psql, [...common, '-q', '-1', '-f', '-'],
    { encoding: 'utf8', input: archiveSql(archive), timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(saved.status, 0, saved.stderr);
  console.log('Imported', archive.metadata.batchId, archive.metadata.status, archive.trials.length, 'scored rows into', db);
}
