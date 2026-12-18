import { Server } from 'socket.io';
import { pool } from '../config/db.js';
import { getCorsOrigin } from '../config/cors.js';
import { getAllQueuesStatus } from '../services/queueService.js';

let io = null;

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: getCorsOrigin(),
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    },
  });

  io.on('connection', (socket) => {
    console.log(`[SOCKET] Client connected: ${socket.id}`);

    socket.on('join_agent', (payload = {}) => {
      const agentId = payload?.agentId;
      if (!agentId) return;
      const room = `agent:${agentId}`;
      socket.join(room);
      console.log(`[SOCKET] ${socket.id} joined ${room}`);
    });

    socket.on('join_call', (payload = {}) => {
      const callId = payload?.callId;
      if (!callId) return;
      const room = `call:${callId}`;
      socket.join(room);
      console.log(`[SOCKET] ${socket.id} joined ${room}`);
    });

    socket.on('join_supervisor', () => {
      socket.join('supervisor');
      console.log(`[SOCKET] ${socket.id} joined supervisor`);
    });

    socket.on('disconnect', (reason) => {
      console.log(`[SOCKET] Client disconnected: ${socket.id} (${reason})`);
    });
  });

  return io;
}

export function getIO() {
  return io;
}

export function emitIncomingCallAssigned(agentId, payload) {
  if (!io || !agentId) return;
  io.to(`agent:${agentId}`).emit('incoming_call_assigned', payload);
}

export function emitCallRingCancelled(agentId, payload) {
  if (!io || !agentId) return;
  io.to(`agent:${agentId}`).emit('call_ring_cancelled', payload);
}

export function emitCallStatusUpdated(callId, payload) {
  if (!io || !callId) return;
  io.to(`call:${callId}`).to('supervisor').emit('call_status_updated', payload);
}

export function emitCallAiAnalysisReady(payload) {
  if (!io || !payload?.call_id) return;
  io.to('supervisor').emit('call_ai_analysis_ready', payload);
}

export function emitAgentStatusUpdated(agent) {
  if (!io || !agent?.id) return;
  const payload = {
    agentId: agent.id,
    name: agent.name,
    status: agent.status,
    activeCallsCount: agent.active_calls_count,
    totalCallsHandled: agent.total_calls_handled,
    lastCallEndedAt: agent.last_call_ended_at,
    updatedAt: agent.updated_at || new Date().toISOString(),
  };
  io.to('supervisor')
    .to(`agent:${agent.id}`)
    .emit('agent_status_updated', payload);
}

export async function emitDashboardMetrics() {
  if (!io) return;

  try {
    const [callCountsRes, agentCountsRes, queues] = await Promise.all([
      pool.query(`
        SELECT status, COUNT(*)::int AS count
        FROM calls
        WHERE status IN ('QUEUED', 'RINGING', 'CONNECTED')
        GROUP BY status
      `),
      pool.query(`
        SELECT status, COUNT(*)::int AS count
        FROM agents
        GROUP BY status
      `),
      getAllQueuesStatus(),
    ]);

    const callMap = new Map(
      callCountsRes.rows.map((r) => [r.status, r.count])
    );

    const agentStatusCounts = {
      OFFLINE: 0,
      AVAILABLE: 0,
      RINGING: 0,
      ON_CALL: 0,
      WRAP_UP: 0,
    };
    for (const row of agentCountsRes.rows) {
      agentStatusCounts[row.status] = row.count;
    }

    const queueDepths = queues.map(({ queueKey, depth }) => ({
      queueKey,
      depth,
    }));

    io.to('supervisor').emit('dashboard_metrics_updated', {
      activeCallsCount: callMap.get('CONNECTED') || 0,
      queuedCallsCount: callMap.get('QUEUED') || 0,
      ringingCallsCount: callMap.get('RINGING') || 0,
      agentStatusCounts,
      queueDepths,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[SOCKET] Failed to emit dashboard metrics:', err.message);
  }
}
