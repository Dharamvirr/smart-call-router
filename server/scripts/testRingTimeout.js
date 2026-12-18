import 'dotenv/config';
import assert from 'node:assert/strict';
import { pool } from '../src/config/db.js';
import { redis } from '../src/config/redis.js';

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:5000';
const parsedTimeout = Number(process.env.RING_TIMEOUT_MS);
const RING_TIMEOUT_MS =
  Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 15000;
const WAIT_BUFFER_MS = 4000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiRequest(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, body };
}

async function resetTestState(availableAgentNames) {
  await pool.query('TRUNCATE TABLE calls RESTART IDENTITY');

  await pool.query(
    `
    UPDATE agents
    SET status = CASE
          WHEN name = ANY($1::text[]) THEN 'AVAILABLE'
          ELSE 'OFFLINE'
        END,
        active_calls_count = 0,
        updated_at = NOW()
    `,
    [availableAgentNames]
  );

  const queueKeys = await redis.keys('call_queue:*');
  const lockKeys = await redis.keys('lock:*');
  const keysToDelete = [...new Set([...queueKeys, ...lockKeys, 'active_queues'])];
  if (keysToDelete.length > 0) {
    await redis.del(...keysToDelete);
  }
}

async function runFlowA() {
  console.log(
    `\n[Flow A] Testing Missed Ring -> Auto-Offline -> Reroute (RING_TIMEOUT_MS=${RING_TIMEOUT_MS}ms)...`
  );
  await resetTestState(['Aarav Sharma', 'Vikram Patel']);

  // 1. Place 1 incoming call -> should ring Agent 1
  const callRes = await apiRequest('/api/calls/incoming', {
    method: 'POST',
    body: JSON.stringify({
      caller_name: 'Timeout FlowA Caller',
      caller_tier: 'VIP',
      required_skill: 'FNO',
      language: 'HINDI',
    }),
  });
  assert.equal(callRes.status, 201, 'Incoming call should return 201');
  assert.equal(callRes.body.assigned, true, 'Call should be assigned');
  assert.equal(callRes.body.call.status, 'RINGING', 'Call should be RINGING');

  const call = callRes.body.call;
  const agent1 = callRes.body.assigned_agent;
  console.log(
    `  Call (id=${call.id}) initially RINGING on ${agent1.name} (id=${agent1.id})`
  );

  // 2. Do NOT accept/reject; wait slightly longer than RING_TIMEOUT_MS
  const waitMs = RING_TIMEOUT_MS + WAIT_BUFFER_MS;
  console.log(`  Waiting ${waitMs}ms for ring timeout to fire...`);
  await sleep(waitMs);

  // 3. Verify Agent 1 is OFFLINE and the same call is now RINGING on Agent 2
  const agent1After = await apiRequest(`/api/agents/${agent1.id}`);
  assert.equal(
    agent1After.body.status,
    'OFFLINE',
    'Agent 1 should be set OFFLINE after missing ring'
  );
  assert.equal(
    agent1After.body.active_calls_count,
    0,
    'Agent 1 active_calls_count should be 0'
  );

  const callAfter = await apiRequest(`/api/calls/${call.id}`);
  assert.equal(
    callAfter.body.status,
    'RINGING',
    'Call should be automatically rerouted and RINGING on Agent 2'
  );
  assert.ok(
    callAfter.body.assigned_agent_id &&
      callAfter.body.assigned_agent_id !== agent1.id,
    'Call must be assigned to a different agent (Agent 2)'
  );

  const agent2After = await apiRequest(
    `/api/agents/${callAfter.body.assigned_agent_id}`
  );
  assert.equal(
    agent2After.body.status,
    'RINGING',
    'Agent 2 should be in RINGING state'
  );

  console.log(
    `  Flow A passed: ${agent1.name} is OFFLINE; Call ${call.id} rerouted to ${agent2After.body.name} (id=${agent2After.body.id})`
  );

  // Cleanly accept Call 1 on Agent 2 so its pending timer is cleared before Flow B
  await apiRequest(`/api/calls/${call.id}/accept`, { method: 'POST' });
}

async function runFlowB() {
  console.log(
    `\n[Flow B] Testing Accept Before Timeout -> Stale Timer Guard (RING_TIMEOUT_MS=${RING_TIMEOUT_MS}ms)...`
  );
  await resetTestState(['Aarav Sharma']);

  // 1. Place 1 call -> rings Aarav Sharma
  const callRes = await apiRequest('/api/calls/incoming', {
    method: 'POST',
    body: JSON.stringify({
      caller_name: 'Timeout FlowB Caller',
      caller_tier: 'REGULAR',
      required_skill: 'FNO',
      language: 'HINDI',
    }),
  });
  assert.equal(callRes.status, 201, 'Incoming call should return 201');
  assert.equal(callRes.body.assigned, true, 'Call should be assigned');
  const call = callRes.body.call;
  const agent = callRes.body.assigned_agent;

  // 2. Immediately accept the call
  const acceptRes = await apiRequest(`/api/calls/${call.id}/accept`, {
    method: 'POST',
  });
  assert.equal(acceptRes.status, 200, 'Accept should return 200');
  assert.equal(acceptRes.body.call.status, 'CONNECTED');
  assert.equal(acceptRes.body.agent.status, 'ON_CALL');
  console.log(`  Call (id=${call.id}) accepted immediately by ${agent.name}`);

  // 3. Wait longer than RING_TIMEOUT_MS and verify no ghost timeout occurred
  const waitMs = RING_TIMEOUT_MS + WAIT_BUFFER_MS;
  console.log(
    `  Waiting ${waitMs}ms to verify clearRingTimeout prevented any stale timeout...`
  );
  await sleep(waitMs);

  const callAfter = await apiRequest(`/api/calls/${call.id}`);
  assert.equal(
    callAfter.body.status,
    'CONNECTED',
    'Call must STILL be CONNECTED after RING_TIMEOUT_MS'
  );
  assert.equal(
    callAfter.body.assigned_agent_id,
    agent.id,
    'Call must still be assigned to the same agent'
  );

  const agentAfter = await apiRequest(`/api/agents/${agent.id}`);
  assert.equal(
    agentAfter.body.status,
    'ON_CALL',
    'Agent must STILL be ON_CALL after RING_TIMEOUT_MS'
  );

  console.log(
    `  Flow B passed: Call ${call.id} remained CONNECTED and ${agent.name} remained ON_CALL`
  );
}

async function main() {
  let exitCode = 0;

  try {
    await runFlowA();
    await runFlowB();

    console.log('\n========================================');
    console.log('       RING TIMEOUT TESTS PASSED        ');
    console.log('========================================\n');
  } catch (err) {
    exitCode = 1;
    console.error('\n========================================');
    console.error('       RING TIMEOUT TESTS FAILED        ');
    console.error('========================================');
    console.error(err);
  } finally {
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(exitCode);
  }
}

main();
