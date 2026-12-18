import 'dotenv/config';
import assert from 'node:assert/strict';
import { pool } from '../src/config/db.js';
import { redis } from '../src/config/redis.js';

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:5000';
const QUEUE_KEY = 'call_queue:FNO:HINDI';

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
  console.log('\n[Flow A] Testing Accept -> End -> 5s Wrap-Up -> Auto-Assign...');
  await resetTestState(['Aarav Sharma']);

  // 1. Place Call 1 -> should immediately ring Aarav Sharma
  const call1Res = await apiRequest('/api/calls/incoming', {
    method: 'POST',
    body: JSON.stringify({
      caller_name: 'FlowA Caller 1',
      caller_tier: 'VIP',
      required_skill: 'FNO',
      language: 'HINDI',
    }),
  });
  assert.equal(call1Res.status, 201, 'Call 1 creation should return 201');
  assert.equal(call1Res.body.assigned, true, 'Call 1 should be assigned');
  assert.equal(call1Res.body.call.status, 'RINGING', 'Call 1 should be RINGING');
  const call1 = call1Res.body.call;
  const agent = call1Res.body.assigned_agent;
  console.log(`  Call 1 (id=${call1.id}) RINGING on ${agent.name} (id=${agent.id})`);

  // 2. Place Call 2 -> should stay QUEUED because only 1 matching agent exists
  const call2Res = await apiRequest('/api/calls/incoming', {
    method: 'POST',
    body: JSON.stringify({
      caller_name: 'FlowA Caller 2',
      caller_tier: 'REGULAR',
      required_skill: 'FNO',
      language: 'HINDI',
    }),
  });
  assert.equal(call2Res.status, 201, 'Call 2 creation should return 201');
  assert.equal(call2Res.body.assigned, false, 'Call 2 should stay queued');
  assert.equal(call2Res.body.call.status, 'QUEUED', 'Call 2 should be QUEUED');
  const call2 = call2Res.body.call;
  console.log(`  Call 2 (id=${call2.id}) QUEUED as expected`);

  // 3. Accept Call 1
  const acceptRes = await apiRequest(`/api/calls/${call1.id}/accept`, {
    method: 'POST',
  });
  assert.equal(acceptRes.status, 200, 'Accept Call 1 should return 200');
  assert.equal(
    acceptRes.body.call.status,
    'CONNECTED',
    'Call 1 should transition to CONNECTED'
  );
  assert.ok(acceptRes.body.call.connected_at, 'connected_at should be set');
  assert.equal(
    acceptRes.body.agent.status,
    'ON_CALL',
    'Agent should transition to ON_CALL'
  );

  const lockAfterAccept = await redis.get(`lock:agent:${agent.id}`);
  assert.equal(lockAfterAccept, null, 'Agent Redis lock should be released');

  const call2WhileOnCall = await apiRequest(`/api/calls/${call2.id}`);
  assert.equal(
    call2WhileOnCall.body.status,
    'QUEUED',
    'Call 2 must remain QUEUED while Call 1 is CONNECTED'
  );
  console.log('  Call 1 CONNECTED, Agent ON_CALL, Call 2 still QUEUED');

  // 4. End Call 1 -> Agent goes to WRAP_UP
  const endRes = await apiRequest(`/api/calls/${call1.id}/end`, {
    method: 'POST',
  });
  assert.equal(endRes.status, 200, 'End Call 1 should return 200');
  assert.equal(
    endRes.body.call.status,
    'COMPLETED',
    'Call 1 should transition to COMPLETED'
  );
  assert.ok(endRes.body.call.ended_at, 'ended_at should be set');
  assert.equal(
    endRes.body.agent.status,
    'WRAP_UP',
    'Agent should transition to WRAP_UP immediately after ending call'
  );
  assert.equal(
    endRes.body.agent.active_calls_count,
    0,
    'Agent active_calls_count should be 0'
  );

  const call2DuringWrapUp = await apiRequest(`/api/calls/${call2.id}`);
  assert.equal(
    call2DuringWrapUp.body.status,
    'QUEUED',
    'Call 2 must remain QUEUED during agent WRAP_UP'
  );
  console.log('  Call 1 COMPLETED, Agent in WRAP_UP, Call 2 still QUEUED');

  // 5. Wait 8 seconds -> Wrap-up finishes (5s) + remote DB routing -> Agent becomes AVAILABLE and auto-picks Call 2
  console.log('  Waiting 8 seconds for 5s wrap-up cooldown + auto-routing...');
  await sleep(8000);

  const call2AfterWrapUp = await apiRequest(`/api/calls/${call2.id}`);
  assert.equal(
    call2AfterWrapUp.body.status,
    'RINGING',
    'Call 2 should automatically transition to RINGING after 5s wrap-up'
  );
  assert.equal(
    call2AfterWrapUp.body.assigned_agent_id,
    agent.id,
    'Call 2 should be assigned to the wrapped-up agent'
  );

  const agentAfterWrapUp = await apiRequest(`/api/agents/${agent.id}`);
  assert.equal(
    agentAfterWrapUp.body.status,
    'RINGING',
    'Agent should be RINGING with Call 2'
  );
  assert.equal(
    agentAfterWrapUp.body.active_calls_count,
    1,
    'Agent active_calls_count should be 1'
  );
  console.log(
    `  Auto-routing succeeded: Call 2 (id=${call2.id}) is now RINGING on ${agent.name}`
  );
}

async function runFlowB() {
  console.log('\n[Flow B] Testing Reject -> Re-Queue & Failover Routing...');

  // Sub-flow B1: Two eligible agents -> rejecting agent excluded, call routed to other agent
  await resetTestState(['Aarav Sharma', 'Vikram Patel']);

  const callRes = await apiRequest('/api/calls/incoming', {
    method: 'POST',
    body: JSON.stringify({
      caller_name: 'FlowB Caller 1',
      caller_tier: 'VIP',
      required_skill: 'FNO',
      language: 'HINDI',
    }),
  });
  assert.equal(callRes.status, 201);
  assert.equal(callRes.body.assigned, true);
  const firstCall = callRes.body.call;
  const firstAgentId = firstCall.assigned_agent_id;

  const rejectRes = await apiRequest(`/api/calls/${firstCall.id}/reject`, {
    method: 'POST',
  });
  assert.equal(rejectRes.status, 200, 'Reject should return 200');
  assert.equal(
    rejectRes.body.rejected_by_agent.id,
    firstAgentId,
    'rejected_by_agent should match initial agent'
  );
  assert.equal(
    rejectRes.body.rejected_by_agent.status,
    'AVAILABLE',
    'Rejecting agent should return to AVAILABLE'
  );
  assert.equal(
    rejectRes.body.reassigned,
    true,
    'Call should be reassigned to another eligible agent'
  );
  assert.equal(
    rejectRes.body.call.status,
    'RINGING',
    'Reassigned call should be RINGING'
  );
  assert.notEqual(
    rejectRes.body.assigned_agent.id,
    firstAgentId,
    'Call should not immediately ring the rejecting agent when another agent is free'
  );
  console.log(
    `  Sub-flow B1 passed: Rejected by agent ${firstAgentId}, reassigned to agent ${rejectRes.body.assigned_agent.id}`
  );

  // Sub-flow B2: Only one eligible agent -> reject puts call back in QUEUED & Redis queue
  await resetTestState(['Aarav Sharma']);

  const singleCallRes = await apiRequest('/api/calls/incoming', {
    method: 'POST',
    body: JSON.stringify({
      caller_name: 'FlowB Caller 2',
      caller_tier: 'VIP',
      required_skill: 'FNO',
      language: 'HINDI',
    }),
  });
  assert.equal(singleCallRes.status, 201);
  assert.equal(singleCallRes.body.assigned, true);
  const soloCall = singleCallRes.body.call;

  const soloRejectRes = await apiRequest(`/api/calls/${soloCall.id}/reject`, {
    method: 'POST',
  });
  assert.equal(soloRejectRes.status, 200, 'Solo reject should return 200');
  assert.equal(
    soloRejectRes.body.reassigned,
    false,
    'Call should not be reassigned when no other agent is free'
  );
  assert.equal(
    soloRejectRes.body.call.status,
    'QUEUED',
    'Call should be reset to QUEUED'
  );
  assert.equal(
    soloRejectRes.body.call.assigned_agent_id,
    null,
    'assigned_agent_id should be cleared to NULL'
  );
  assert.equal(
    soloRejectRes.body.rejected_by_agent.status,
    'AVAILABLE',
    'Rejecting agent should be AVAILABLE'
  );

  const redisQueueMembers = await redis.zrange(QUEUE_KEY, 0, -1);
  assert.ok(
    redisQueueMembers.includes(String(soloCall.id)),
    'Rejected call must be pushed back into Redis priority queue'
  );
  console.log(
    `  Sub-flow B2 passed: Call ${soloCall.id} reset to QUEUED and restored in ${QUEUE_KEY}`
  );
}

async function main() {
  let exitCode = 0;

  try {
    await runFlowA();
    await runFlowB();

    console.log('\n========================================');
    console.log('      CALL LIFECYCLE TESTS PASSED       ');
    console.log('========================================\n');
  } catch (err) {
    exitCode = 1;
    console.error('\n========================================');
    console.error('      CALL LIFECYCLE TESTS FAILED       ');
    console.error('========================================');
    console.error(err);
  } finally {
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(exitCode);
  }
}

main();
