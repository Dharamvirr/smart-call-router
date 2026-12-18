const DEFAULT_RING_TIMEOUT_MS = 15000;
const ringTimers = new Map();

export function getRingTimeoutMs() {
  const parsed = Number(process.env.RING_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_RING_TIMEOUT_MS;
}

export function clearRingTimeout(callId) {
  const key = Number(callId);
  const existingHandle = ringTimers.get(key);
  if (existingHandle) {
    clearTimeout(existingHandle);
    ringTimers.delete(key);
  }
}

export function startRingTimeout(callId, agentId, onTimeout) {
  const key = Number(callId);
  clearRingTimeout(key);

  if (typeof onTimeout !== 'function') {
    throw new Error('onTimeout callback is required for startRingTimeout.');
  }

  const timeoutMs = getRingTimeoutMs();
  const handle = setTimeout(async () => {
    ringTimers.delete(key);
    try {
      await onTimeout(key, agentId);
    } catch (err) {
      console.error(
        `[RING_TIMEOUT] Error handling ring timeout for Call ${key} (Agent ${agentId}):`,
        err
      );
    }
  }, timeoutMs);

  if (typeof handle.unref === 'function') {
    handle.unref();
  }

  ringTimers.set(key, handle);
  return handle;
}
