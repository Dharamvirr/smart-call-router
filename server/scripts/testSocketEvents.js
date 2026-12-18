import 'dotenv/config';
import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { pool } from '../src/config/db.js';
import { redis } from '../src/config/redis.js';

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:5000';

async function apiRequest(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, body };
}

function connectSocket(label) {
  return new Promise((resolve, reject) => {
    const socket = createClient(BASE_URL, {
      transports: ['websocket'],
      reconnection: false,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error(`[${label}] Socket connection timed out`));
    }, 5000);

    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });

    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(new Error(`[${label}] Connect error: ${err.message}`));
    });
  });
}

function waitForEvent(socket, eventName, predicate = () => true, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(
        new Error(
          `Timed out after ${timeoutMs}ms waiting for socket event '${eventName}'`
        )
      );
    }, timeoutMs);

    function handler(payload) {
      try {
        if (predicate(payload)) {
          clearTimeout(timer);
          socket.off(eventName, handler);
          resolve(payload);
        }
      } catch (err) {
        clearTimeout(timer);
        socket.off(eventName, handler);
        reject(err);
      }
    }

    socket.on(eventName, handler);
  });
}

async function resetTestState() {
  await pool.query('TRUNCATE TABLE calls RESTART IDENTITY');
  await pool.query(`
    UPDATE agents
    SET status = 'OFFLINE',
        active_calls_count = 0,
        updated_at = NOW()
  `);

  const queueKeys = await redis.keys('call_queue:*');
  const lockKeys = await redis.keys('lock:*');
  const keysToDelete = [...new Set([...queueKeys, ...lockKeys, 'active_queues'])];
  if (keysToDelete.length > 0) {
    await redis.del(...keysToDelete);
  }

  const { rows } = await pool.query(
    `SELECT id, name, skills, languages FROM agents WHERE name = 'Aarav Sharma' LIMIT 1`
  );
  assert.ok(rows.length === 1, 'Seeded agent Aarav Sharma must exist');
  return rows[0];
}

async function main() {
  let exitCode = 0;
  let supervisorSocket = null;
  let agentSocket = null;
  let callerSocket = null;

  try {
    console.log('\n[Step 1] Resetting state & connecting Socket.io clients...');
    const agent = await resetTestState();

    supervisorSocket = await connectSocket('supervisor');
    supervisorSocket.emit('join_supervisor');

    agentSocket = await connectSocket('agent');
    agentSocket.emit('join_agent', { agentId: agent.id });

    // Set agent AVAILABLE via REST API
    const availableEventPromise = waitForEvent(
      supervisorSocket,
      'agent_status_updated',
      (p) => p.agentId === agent.id && p.status === 'AVAILABLE'
    );
    const statusRes = await apiRequest(`/api/agents/${agent.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'AVAILABLE' }),
    });
    assert.equal(statusRes.status, 200, 'Setting agent AVAILABLE should succeed');
    await availableEventPromise;
    console.log(`  ${agent.name} (id=${agent.id}) is AVAILABLE and joined room`);

    // Step 2: Place incoming call and verify incoming_call_assigned + RINGING + dashboard_metrics_updated
    console.log('\n[Step 2] Placing incoming call & verifying real-time assignment...');
    const incomingAssignedPromise = waitForEvent(
      agentSocket,
      'incoming_call_assigned',
      (p) => p.callerName === 'Socket Test Caller'
    );
    const ringingAgentPromise = waitForEvent(
      supervisorSocket,
      'agent_status_updated',
      (p) => p.agentId === agent.id && p.status === 'RINGING'
    );
    const metricsPromise = waitForEvent(
      supervisorSocket,
      'dashboard_metrics_updated',
      (p) => typeof p.ringingCallsCount === 'number' && p.agentStatusCounts?.RINGING >= 1
    );

    const callRes = await apiRequest('/api/calls/incoming', {
      method: 'POST',
      body: JSON.stringify({
        caller_name: 'Socket Test Caller',
        caller_tier: 'VIP',
        required_skill: 'FNO',
        language: 'HINDI',
      }),
    });
    assert.equal(callRes.status, 201);
    assert.equal(callRes.body.assigned, true);
    const call = callRes.body.call;

    callerSocket = await connectSocket('caller');
    callerSocket.emit('join_call', { callId: call.id });

    const [assignedPayload, ringingAgentPayload, metricsPayload] =
      await Promise.all([
        incomingAssignedPromise,
        ringingAgentPromise,
        metricsPromise,
      ]);

    assert.equal(assignedPayload.callId, call.id);
    assert.ok(
      typeof assignedPayload.ringTimeoutMs === 'number' &&
        assignedPayload.ringTimeoutMs > 0,
      'incoming_call_assigned must include ringTimeoutMs'
    );
    assert.equal(ringingAgentPayload.status, 'RINGING');
    assert.ok(metricsPayload.ringingCallsCount >= 1);
    console.log(
      `  PASS: agentSocket received incoming_call_assigned (callId=${assignedPayload.callId}, ringTimeoutMs=${assignedPayload.ringTimeoutMs})`
    );
    console.log(
      '  PASS: supervisorSocket received agent_status_updated (RINGING) & dashboard_metrics_updated'
    );

    // Step 3: Accept call -> call_status_updated (CONNECTED) + agent_status_updated (ON_CALL)
    console.log('\n[Step 3] Accepting call & verifying CONNECTED / ON_CALL events...');
    const callerConnectedPromise = waitForEvent(
      callerSocket,
      'call_status_updated',
      (p) => p.callId === call.id && p.status === 'CONNECTED'
    );
    const supervisorConnectedPromise = waitForEvent(
      supervisorSocket,
      'call_status_updated',
      (p) => p.callId === call.id && p.status === 'CONNECTED'
    );
    const onCallAgentPromise = waitForEvent(
      supervisorSocket,
      'agent_status_updated',
      (p) => p.agentId === agent.id && p.status === 'ON_CALL'
    );

    const acceptRes = await apiRequest(`/api/calls/${call.id}/accept`, {
      method: 'POST',
    });
    assert.equal(acceptRes.status, 200);

    await Promise.all([
      callerConnectedPromise,
      supervisorConnectedPromise,
      onCallAgentPromise,
    ]);
    console.log(
      '  PASS: call_status_updated (CONNECTED) & agent_status_updated (ON_CALL) received'
    );

    // Step 4: End call -> COMPLETED -> WRAP_UP -> 5s -> AVAILABLE
    console.log(
      '\n[Step 4] Ending call & verifying COMPLETED -> WRAP_UP -> 5s AVAILABLE...'
    );
    const callerCompletedPromise = waitForEvent(
      callerSocket,
      'call_status_updated',
      (p) => p.callId === call.id && p.status === 'COMPLETED'
    );
    const supervisorCompletedPromise = waitForEvent(
      supervisorSocket,
      'call_status_updated',
      (p) => p.callId === call.id && p.status === 'COMPLETED'
    );
    const wrapUpAgentPromise = waitForEvent(
      supervisorSocket,
      'agent_status_updated',
      (p) => p.agentId === agent.id && p.status === 'WRAP_UP'
    );
    const availableAfterWrapUpPromise = waitForEvent(
      supervisorSocket,
      'agent_status_updated',
      (p) => p.agentId === agent.id && p.status === 'AVAILABLE',
      10000
    );

    const endRes = await apiRequest(`/api/calls/${call.id}/end`, {
      method: 'POST',
    });
    assert.equal(endRes.status, 200);

    await Promise.all([
      callerCompletedPromise,
      supervisorCompletedPromise,
      wrapUpAgentPromise,
    ]);
    console.log(
      '  PASS: call_status_updated (COMPLETED) & agent_status_updated (WRAP_UP) received'
    );

    console.log('  Waiting ~5s for wrap-up expiry AVAILABLE event...');
    await availableAfterWrapUpPromise;
    console.log('  PASS: agent_status_updated (AVAILABLE) received after wrap-up');

    console.log('\n========================================');
    console.log('       SOCKET.IO TESTS PASSED           ');
    console.log('========================================\n');
  } catch (err) {
    exitCode = 1;
    console.error('\n========================================');
    console.error('       SOCKET.IO TESTS FAILED           ');
    console.error('========================================');
    console.error(err);
  } finally {
    supervisorSocket?.disconnect();
    agentSocket?.disconnect();
    callerSocket?.disconnect();
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(exitCode);
  }
}

main();
