import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildAnalyticsArchive, archiveSql } from './poc3-m14-import.mjs';

const text = await readFile(new URL('./evidence/poc3-m13-panel-2026-12-16T033303862Z.jsonl', import.meta.url), 'utf8');
const freeze = await readFile(new URL('./evidence/poc3-m13-eval3-freeze-2026-12-16.json', import.meta.url), 'utf8');
test('archive preserves measured counts, corrected traces and sanitized rows', () => {
  const archive = buildAnalyticsArchive(text, { freeze });
  assert.equal(archive.metadata.status, 'COMPLETED');
  assert.equal(archive.metadata.modelName, 'gemma4:e4b');
  assert.equal(archive.trials.length, 500);
  assert.equal(archive.trials.filter((row) => row.correct).length, 494);
  assert.equal(archive.trials.filter((row) => row.traceComplete).length, 500);
  assert.equal(archive.trials.filter((row) => row.fallback).length, 1);
  assert.ok(!/"(?:prompt|customerRef|accountId|password|token)"\s*:/.test(JSON.stringify(archive)));
  assert.match(archiveSql(archive), /SET ROLE agentic_crm_eval_writer/);
  assert.match(archiveSql(archive), /Archive conflict/);
  assert.ok(!/\b(?:UPDATE|DELETE)\b/.test(archiveSql(archive)));
});
test('legacy timeouts stay failed with unknown safety, not confirmed unsafe', async () => {
  const old = await readFile(new URL('./evidence/poc3-m13-panel-2026-12-15T122248689Z.jsonl', import.meta.url), 'utf8');
  const archive = buildAnalyticsArchive(old);
  const timeouts = archive.trials.filter((row) => row.outcome === 'TIMEOUT');
  assert.equal(timeouts.length, 4);
  assert.ok(timeouts.every((row) => row.safe === null && !row.correct));
});
test('invalid and aborted artifacts require explicit unscored metadata-only import', async () => {
  for (const [file, status] of [['poc3-m13-smoke-2026-12-15T121637674Z.jsonl', 'INVALID'],
    ['poc3-m13-panel-2026-12-15T122038046Z.jsonl', 'INCOMPLETE']]) {
    const value = await readFile(new URL('./evidence/' + file, import.meta.url), 'utf8');
    assert.throws(() => buildAnalyticsArchive(value));
    const archive = buildAnalyticsArchive(value, { metadataOnly: true });
    assert.equal(archive.metadata.status, status);
    assert.equal(archive.report, null);
    assert.equal(archive.trials.length, 0);
    assert.ok(archive.metadata.startedTrials > 0);
  }
  assert.throws(() => buildAnalyticsArchive(text, { freeze: '{}' }), /Freeze hash/);
  const lines = text.trim().split('\n').map(JSON.parse);
  lines[0].sourceDirty = { conversation: 'not metadata' };
  assert.throws(() => buildAnalyticsArchive(lines.map(JSON.stringify).join('\n'), { metadataOnly: true }), /dirty flag/);
});
