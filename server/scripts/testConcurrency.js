import 'dotenv/config';
import assert from 'node:assert/strict';
import { pool } from '../src/config/db.js';
import { redis } from '../src/config/redis.js';

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:5000';
const QUEUE_KEY = 'call_queue:FNO:HINDI';

async function resetTestState() {
  console.log('\n[Step A] Resetting PostgreSQL and Redis state...');

  await pool.query('TRUNCATE TABLE calls RESTART IDENTITY');

  await pool.query(`
    UPDATE agents
    SET status = CASE
          WHEN name IN ('Aarav Sharma', 'Vikram Patel') THEN 'AVAILABLE'
          ELSE 'OFFLINE'
        END,
        active_calls_count = 0,
        updated_at = NOW()
  `);

  const queueKeys = await redis.keys('call_queue:*');
  const keysToDelete = [...new Set([...queueKeys, 'active_queues'])];
  if (keysToDelete.length > 0) {
    await redis.del(...keysToDelete);
  }

  const { rows: availableAgents } = await pool.query(
    `SELECT id, name, tier, skills, languages FROM agents WHERE status = 'AVAILABLE' ORDER BY id ASC`
  );
  console.log(
    `Available FNO+HINDI agents ready: ${availableAgents.map((a) => `${a.name} (${a.tier})`).join(', ')}`
  );
}

async function fireBurstLoad() {
  console.log(
    '\n[Step B] Firing 15 simultaneous incoming calls (5 VIP, 10 REGULAR)...'
  );

  const requests = [];

  for (let i = 1; i <= 5; i += 1) {
    requests.push({
      caller_name: `VIP Caller ${i}`,
      caller_tier: 'VIP',
      required_skill: 'FNO',
      language: 'HINDI',
    });
  }

  for (let i = 1; i <= 10; i += 1) {
    requests.push({
      caller_name: `Regular Caller ${i}`,
      caller_tier: 'REGULAR',
      required_skill: 'FNO',
      language: 'HINDI',
    });
  }

  const responses = await Promise.all(
    requests.map(async (payload) => {
      const res = await fetch(`${BASE_URL}/api/calls/incoming`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      return { status: res.status, body };
    })
  );

  return responses;
}

async function runAssertions(responses) {
  console.log('\n[Step C] Running automated concurrency assertions...');

  // 1. Assert zero HTTP 500 errors (all 15 should succeed with 201)
  const serverErrors = responses.filter((r) => r.status >= 500);
  assert.equal(
    serverErrors.length,
    0,
    `Expected 0 HTTP 5xx errors, got ${serverErrors.length}`
  );
  const nonCreated = responses.filter((r) => r.status !== 201);
  assert.equal(
    nonCreated.length,
    0,
    `Expected all 15 requests to return HTTP 201, got ${nonCreated.map((r) => r.status).join(', ')}`
  );

  // 2. Query PostgreSQL calls and assert exact RINGING === 2 and QUEUED === 13
  const { rows: allCalls } = await pool.query(`
    SELECT c.id, c.caller_name, c.caller_tier, c.status, c.assigned_agent_id,
           a.name AS agent_name
    FROM calls c
    LEFT JOIN agents a ON a.id = c.assigned_agent_id
    ORDER BY c.id ASC
  `);

  const ringingCalls = allCalls.filter((c) => c.status === 'RINGING');
  const queuedCalls = allCalls.filter((c) => c.status === 'QUEUED');

  assert.equal(
    ringingCalls.length,
    2,
    `Expected exactly 2 RINGING calls, got ${ringingCalls.length}`
  );
  assert.equal(
    queuedCalls.length,
    13,
    `Expected exactly 13 QUEUED calls, got ${queuedCalls.length}`
  );

  // 3. Assert zero duplicate assigned_agent_id among RINGING calls
  const assignedAgentIds = ringingCalls.map((c) => c.assigned_agent_id);
  const uniqueAgentIds = new Set(assignedAgentIds);
  assert.equal(
    uniqueAgentIds.size,
    ringingCalls.length,
    `Duplicate agent assignment detected: ${assignedAgentIds.join(', ')}`
  );

  // 4. Assert all RINGING agents have active_calls_count === 1
  const { rows: ringingAgents } = await pool.query(
    `SELECT id, name, status, active_calls_count FROM agents WHERE status = 'RINGING'`
  );
  assert.equal(
    ringingAgents.length,
    2,
    `Expected 2 RINGING agents, got ${ringingAgents.length}`
  );
  for (const agent of ringingAgents) {
    assert.equal(
      agent.active_calls_count,
      1,
      `Agent ${agent.name} has active_calls_count=${agent.active_calls_count}, expected 1`
    );
  }

  // 5. Query Redis call_queue:FNO:HINDI and verify depth=13 and VIPs strictly before REGULARs
  const redisCallIds = await redis.zrange(QUEUE_KEY, 0, -1);
  assert.equal(
    redisCallIds.length,
    13,
    `Expected Redis queue depth 13, got ${redisCallIds.length}`
  );

  const callMap = new Map(allCalls.map((c) => [String(c.id), c]));
  const orderedQueuedCalls = redisCallIds.map((id, index) => {
    const call = callMap.get(String(id));
    assert.ok(call, `Redis callId ${id} missing from PostgreSQL`);
    return {
      position: index + 1,
      call_id: call.id,
      caller_name: call.caller_name,
      caller_tier: call.caller_tier,
      status: call.status,
    };
  });

  let seenRegular = false;
  for (const qCall of orderedQueuedCalls) {
    if (qCall.caller_tier === 'REGULAR') {
      seenRegular = true;
    } else if (qCall.caller_tier === 'VIP' && seenRegular) {
      assert.fail(
        `Priority violation: VIP call ${qCall.call_id} appeared after a REGULAR call in Redis queue`
      );
    }
  }

  console.log('\nAssigned Calls (RINGING):');
  console.table(
    ringingCalls.map((c) => ({
      call_id: c.id,
      caller_name: c.caller_name,
      caller_tier: c.caller_tier,
      assigned_agent_id: c.assigned_agent_id,
      agent_name: c.agent_name,
    }))
  );

  console.log('Top 5 Queued Calls in Redis:');
  console.table(orderedQueuedCalls.slice(0, 5));
}

async function main() {
  let exitCode = 0;

  try {
    await resetTestState();
    const responses = await fireBurstLoad();
    await runAssertions(responses);

    console.log('\n========================================');
    console.log('        CONCURRENCY TEST PASSED         ');
    console.log('========================================\n');
  } catch (err) {
    exitCode = 1;
    console.error('\n========================================');
    console.error('        CONCURRENCY TEST FAILED         ');
    console.error('========================================');
    console.error(err);
  } finally {
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(exitCode);
  }
}

main();
