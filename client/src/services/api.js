import axios from 'axios';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 5000,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Queries the backend /api/health endpoint and returns normalized health state.
 */
export async function checkApiHealth() {
  try {
    const response = await api.get('/api/health');
    const isHealthy = response.data?.status === 'ok';
    return {
      healthy: isHealthy,
      data: response.data,
    };
  } catch (error) {
    return {
      healthy: false,
      data: error.response?.data || null,
      error: error.message || 'Backend API unreachable',
    };
  }
}

export async function placeIncomingCall(payload) {
  const response = await api.post('/api/calls/incoming', payload);
  return response.data;
}

export async function getCalls(params = {}) {
  const response = await api.get('/api/calls', { params });
  return response.data;
}

export async function getCallById(callId) {
  const response = await api.get(`/api/calls/${callId}`);
  return response.data;
}

export async function getQueues() {
  const response = await api.get('/api/calls/queues');
  return response.data;
}

export async function getAgents() {
  const response = await api.get('/api/agents');
  return response.data;
}

export async function updateAgentStatus(agentId, status) {
  const response = await api.patch(`/api/agents/${agentId}/status`, { status });
  return response.data;
}

export async function acceptCall(callId) {
  const response = await api.post(`/api/calls/${callId}/accept`);
  return response.data;
}

export async function rejectCall(callId) {
  const response = await api.post(`/api/calls/${callId}/reject`);
  return response.data;
}

export async function endCall(callId, payload = {}) {
  const response = await api.post(`/api/calls/${callId}/end`, payload);
  return response.data;
}

export async function getAnalyticsSummary() {
  const response = await api.get('/api/analytics/summary');
  return response.data;
}

export async function getCallHistory(filters = {}) {
  const params = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null) {
      const trimmed = String(value).trim();
      if (trimmed && trimmed.toUpperCase() !== 'ALL') {
        params[key] = trimmed;
      }
    }
  }
  const response = await api.get('/api/calls/history', { params });
  return response.data;
}

export default api;
