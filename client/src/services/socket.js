import { io } from 'socket.io-client';

const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

/**
 * Singleton Socket.io client that stays connected and joins the supervisor room
 * on every initial connection and automatic reconnection.
 */
const socket = io(SOCKET_URL, {
  autoConnect: true,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});

socket.on('connect', () => {
  socket.emit('join_supervisor');
});

export function joinAgentRoom(agentId) {
  if (!agentId) return;
  socket.emit('join_agent', { agentId: Number(agentId) });
}

export function joinCallRoom(callId) {
  if (!callId) return;
  socket.emit('join_call', { callId: Number(callId) });
}

export default socket;
