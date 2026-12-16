// Runner diagnostics. Timers cannot enforce a wall-clock deadline while the host is asleep.
export async function fetchJson(url, options = {}, timeoutMs = 35000, fetchImpl = fetch) {
  const startedUtc = new Date().toISOString();
  const wallStarted = Date.now(), monotonicStarted = performance.now();
  let phase = 'HEADERS', lastTick = monotonicStarted, maxGap = 0;
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(new DOMException('Request deadline exceeded', 'TimeoutError')), timeoutMs);
  const heartbeat = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - lastTick);
    lastTick = now;
  }, 100);
  const timing = () => {
    const monotonicElapsedMs = Math.round((performance.now() - monotonicStarted) * 100) / 100;
    const wallElapsedMs = Date.now() - wallStarted;
    const eventLoopMaxGapMs = Math.round(Math.max(maxGap, performance.now() - lastTick) * 100) / 100;
    return { startedUtc, endedUtc: new Date().toISOString(), requestPhase: phase,
      requestedTimeoutMs: timeoutMs, wallElapsedMs, monotonicElapsedMs, eventLoopMaxGapMs,
      deadlineOverrunMs: Math.max(0, wallElapsedMs - timeoutMs),
      interruptionSuspected: eventLoopMaxGapMs >= 1000 || wallElapsedMs - monotonicElapsedMs >= 1000 };
  };
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    phase = 'BODY';
    const payload = await response.json();
    // A suspended process may receive a ready response before its overdue timer runs.
    if (Date.now() - wallStarted >= timeoutMs || performance.now() - monotonicStarted >= timeoutMs)
      throw new DOMException('Request deadline exceeded', 'TimeoutError');
    return { response, payload, timing: timing() };
  } catch (error) {
    const failure = controller.signal.aborted ? controller.signal.reason : error;
    failure.m13Timing = timing();
    throw failure;
  } finally {
    clearTimeout(deadline);
    clearInterval(heartbeat);
  }
}
