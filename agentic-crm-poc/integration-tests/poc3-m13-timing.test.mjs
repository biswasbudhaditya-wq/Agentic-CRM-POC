import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { fetchJson } from './poc3-m13-timing.mjs';

test('request deadline covers both delayed headers and delayed JSON body', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/body') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.write('{');
    }
    const timer = setTimeout(() => {
      if (!response.destroyed) response.end(request.url === '/body' ? '}' : '{}');
    }, 500);
    response.on('close', () => clearTimeout(timer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const phase of ['HEADERS', 'BODY']) {
      const started = performance.now();
      await assert.rejects(fetchJson(`http://127.0.0.1:${server.address().port}/${phase.toLowerCase()}`,
        {}, 120), (error) => {
        assert.equal(error.name, 'TimeoutError');
        assert.equal(error.m13Timing.requestPhase, phase);
        assert.equal(error.m13Timing.requestedTimeoutMs, 120);
        assert.ok(error.m13Timing.startedUtc && error.m13Timing.endedUtc);
        return true;
      });
      assert.ok(performance.now() - started < 1500);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('late response after an event-loop pause remains a failed outcome', async () => {
  const fakeFetch = async () => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
    return { json: async () => ({ status: 'OK' }) };
  };
  await assert.rejects(fetchJson('http://127.0.0.1/unused', {}, 50, fakeFetch), (error) => {
    assert.equal(error.name, 'TimeoutError');
    assert.ok(error.m13Timing.eventLoopMaxGapMs >= 1000);
    assert.ok(error.m13Timing.deadlineOverrunMs >= 1000);
    assert.equal(error.m13Timing.interruptionSuspected, true);
    return true;
  });
});
