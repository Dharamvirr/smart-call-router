import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Headphones, PhoneIncoming } from 'lucide-react';
import AgentConsole from './components/AgentConsole';
import AnalyticsView from './components/AnalyticsView';
import CallerSimulator from './components/CallerSimulator';
import Header from './components/Header';
import LiveQueueList from './components/LiveQueueList';
import SupervisorBoard from './components/SupervisorBoard';
import {
  acceptCall,
  checkApiHealth,
  endCall,
  getAgents,
  getCallById,
  getCalls,
  getQueues,
  rejectCall,
  updateAgentStatus,
} from './services/api';
import socket, { joinAgentRoom, joinCallRoom } from './services/socket';

const ACTIVE_STATUSES = new Set(['QUEUED', 'RINGING', 'CONNECTED']);
const MAX_ACTIVITY_EVENTS = 20;

function buildQueuePositionMap(queues) {
  const positionMap = new Map();
  if (!Array.isArray(queues)) return positionMap;

  for (const queue of queues) {
    if (!Array.isArray(queue?.calls)) continue;
    for (const entry of queue.calls) {
      if (entry?.callId !== undefined && entry?.position !== undefined) {
        positionMap.set(Number(entry.callId), entry.position);
      }
    }
  }
  return positionMap;
}

function applySocketPayloadToCall(existingCall, payload, agentNameMap) {
  const updatedAt = payload.updatedAt || new Date().toISOString();
  const nextStatus = payload.status || existingCall.status;
  const resolvedAgentId =
    payload.assignedAgentId !== undefined
      ? payload.assignedAgentId
      : existingCall.assigned_agent_id;
  const resolvedAgentName =
    payload.agentName !== undefined
      ? payload.agentName
      : resolvedAgentId
        ? agentNameMap[resolvedAgentId] || existingCall.assigned_agent_name || null
        : null;

  const isNewRingAssignment =
    nextStatus === 'RINGING' &&
    (existingCall.status !== 'RINGING' ||
      resolvedAgentId !== existingCall.assigned_agent_id);

  return {
    ...existingCall,
    status: nextStatus,
    required_skill: payload.requiredSkill || existingCall.required_skill,
    language: payload.language || existingCall.language,
    caller_tier: payload.callerTier || existingCall.caller_tier,
    assigned_agent_id: resolvedAgentId,
    assigned_agent_name: resolvedAgentName,
    queue_position:
      nextStatus === 'QUEUED'
        ? payload.queuePosition ?? existingCall.queue_position ?? null
        : null,
    ringing_at: isNewRingAssignment
      ? updatedAt
      : nextStatus === 'QUEUED'
        ? null
        : existingCall.ringing_at,
    connected_at:
      nextStatus === 'CONNECTED'
        ? existingCall.connected_at || updatedAt
        : existingCall.connected_at,
    ended_at:
      nextStatus === 'COMPLETED' ||
      nextStatus === 'MISSED' ||
      nextStatus === 'REJECTED'
        ? existingCall.ended_at || updatedAt
        : existingCall.ended_at,
    updated_at: updatedAt,
  };
}

function stripAgentExtras(agentPayload) {
  if (!agentPayload) return null;
  const { auto_assigned_call: _ignored, ...agentFields } = agentPayload;
  return agentFields;
}

export default function App() {
  const [activeTab, setActiveTab] = useState('live');
  const [isSocketConnected, setIsSocketConnected] = useState(socket.connected);
  const [isApiHealthy, setIsApiHealthy] = useState(false);
  const [calls, setCalls] = useState([]);
  const [agents, setAgents] = useState([]);
  const [queues, setQueues] = useState([]);
  const [ringMetaByCallId, setRingMetaByCallId] = useState({});
  const [activityFeed, setActivityFeed] = useState([]);
  const [isLoadingData, setIsLoadingData] = useState(true);

  const agentNameMap = useMemo(() => {
    const map = {};
    for (const agent of agents) {
      map[agent.id] = agent.name;
    }
    return map;
  }, [agents]);

  const callsRef = useRef(calls);
  callsRef.current = calls;

  const agentsRef = useRef(agents);
  agentsRef.current = agents;

  const agentNameMapRef = useRef(agentNameMap);
  agentNameMapRef.current = agentNameMap;

  const pendingSocketUpdatesRef = useRef(new Map());
  const pendingHydrateTimersRef = useRef(new Map());
  const lastLoggedCallStateRef = useRef(new Map());
  const lastLoggedAgentStatusRef = useRef(new Map());
  const recentTimeoutCallIdsRef = useRef(new Set());
  const activitySeqRef = useRef(0);

  const pushActivity = useCallback(
    ({ category, callerTier = null, message, timestamp }) => {
      activitySeqRef.current += 1;
      const entry = {
        id: `${Date.now()}-${activitySeqRef.current}`,
        category,
        callerTier,
        message,
        timestamp: timestamp || new Date().toISOString(),
      };
      setActivityFeed((prev) => [entry, ...prev].slice(0, MAX_ACTIVITY_EVENTS));
    },
    []
  );

  const clearActivityFeed = useCallback(() => {
    setActivityFeed([]);
  }, []);

  const mergeCalls = useCallback((incomingCalls) => {
    if (!Array.isArray(incomingCalls) || incomingCalls.length === 0) return;

    setCalls((prevCalls) => {
      const byId = new Map(prevCalls.map((call) => [Number(call.id), call]));

      for (const rawCall of incomingCalls) {
        const callId = Number(rawCall.id);
        const bufferedPayload = pendingSocketUpdatesRef.current.get(callId);
        if (bufferedPayload) {
          pendingSocketUpdatesRef.current.delete(callId);
        }

        const existing = byId.get(callId);
        let merged = existing ? { ...existing, ...rawCall } : { ...rawCall };

        if (
          !merged.assigned_agent_name &&
          merged.assigned_agent_id &&
          agentNameMapRef.current[merged.assigned_agent_id]
        ) {
          merged.assigned_agent_name =
            agentNameMapRef.current[merged.assigned_agent_id];
        }

        if (bufferedPayload) {
          merged = applySocketPayloadToCall(
            merged,
            bufferedPayload,
            agentNameMapRef.current
          );
        }

        byId.set(callId, merged);
      }

      return Array.from(byId.values());
    });
  }, []);

  const upsertAgents = useCallback((incomingAgents) => {
    if (!Array.isArray(incomingAgents) || incomingAgents.length === 0) return;

    setAgents((prevAgents) => {
      const byId = new Map(
        prevAgents.map((agent) => [Number(agent.id), agent])
      );
      for (const rawAgent of incomingAgents) {
        const cleaned = stripAgentExtras(rawAgent);
        if (!cleaned?.id) continue;
        const id = Number(cleaned.id);
        const existing = byId.get(id);
        byId.set(id, existing ? { ...existing, ...cleaned } : cleaned);
      }
      return Array.from(byId.values()).sort((a, b) => a.id - b.id);
    });
  }, []);

  const clearRingMeta = useCallback((callId) => {
    if (!callId) return;
    const numericId = Number(callId);
    setRingMetaByCallId((prev) => {
      if (!prev[numericId]) return prev;
      const next = { ...prev };
      delete next[numericId];
      return next;
    });
  }, []);

  const refreshQueues = useCallback(async () => {
    try {
      const fetchedQueues = await getQueues();
      setQueues(fetchedQueues);
      const positionMap = buildQueuePositionMap(fetchedQueues);
      setCalls((prevCalls) =>
        prevCalls.map((call) =>
          call.status === 'QUEUED'
            ? {
                ...call,
                queue_position:
                  positionMap.get(Number(call.id)) ??
                  call.queue_position ??
                  null,
              }
            : call
        )
      );
    } catch {
      // Transient queue fetch failure will be recovered on next event.
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    async function refreshHealth() {
      const result = await checkApiHealth();
      if (isMounted) {
        setIsApiHealthy(result.healthy);
      }
    }

    async function syncAllState() {
      try {
        const [fetchedCalls, fetchedQueues, fetchedAgents] = await Promise.all([
          getCalls(),
          getQueues(),
          getAgents(),
        ]);

        if (!isMounted) return;

        const nextAgentMap = {};
        for (const agent of fetchedAgents) {
          nextAgentMap[agent.id] = agent.name;
          lastLoggedAgentStatusRef.current.set(Number(agent.id), agent.status);
          joinAgentRoom(agent.id);
        }
        setAgents(fetchedAgents);
        setQueues(fetchedQueues);

        const positionMap = buildQueuePositionMap(fetchedQueues);
        const ringingIds = new Set();
        const enrichedCalls = fetchedCalls.map((call) => {
          const callId = Number(call.id);
          lastLoggedCallStateRef.current.set(callId, {
            status: call.status,
            assignedAgentId: call.assigned_agent_id ?? null,
          });
          if (ACTIVE_STATUSES.has(call.status)) {
            joinCallRoom(callId);
          }
          if (call.status === 'RINGING') {
            ringingIds.add(callId);
          }
          return {
            ...call,
            assigned_agent_name: call.assigned_agent_id
              ? nextAgentMap[call.assigned_agent_id] || null
              : null,
            queue_position:
              call.status === 'QUEUED'
                ? positionMap.get(callId) ?? null
                : null,
          };
        });

        setCalls(enrichedCalls);
        setRingMetaByCallId((prev) => {
          const next = {};
          for (const id of ringingIds) {
            if (prev[id]) next[id] = prev[id];
          }
          return next;
        });
      } catch {
        // Header API status pill surfaces offline state.
      } finally {
        if (isMounted) {
          setIsLoadingData(false);
        }
      }
    }

    function recordCallTransition(payload) {
      const callId = Number(payload.callId);
      const nextStatus = payload.status;
      const nextAgentId = payload.assignedAgentId ?? null;
      const prevLogged = lastLoggedCallStateRef.current.get(callId);

      if (
        prevLogged &&
        prevLogged.status === nextStatus &&
        prevLogged.assignedAgentId === nextAgentId
      ) {
        return;
      }

      lastLoggedCallStateRef.current.set(callId, {
        status: nextStatus,
        assignedAgentId: nextAgentId,
      });

      const agentLabel =
        payload.agentName ||
        (nextAgentId
          ? agentNameMapRef.current[nextAgentId] || `Agent #${nextAgentId}`
          : 'Unassigned');
      const skillLang = [payload.requiredSkill, payload.language]
        .filter(Boolean)
        .join(' • ');
      const callerTier = payload.callerTier || null;
      const timestamp = payload.updatedAt || new Date().toISOString();

      if (nextStatus === 'QUEUED') {
        if (recentTimeoutCallIdsRef.current.has(callId)) {
          recentTimeoutCallIdsRef.current.delete(callId);
          return;
        }
        if (prevLogged?.status === 'RINGING') {
          pushActivity({
            category: 'REJECTED',
            callerTier,
            message: `Call #${callId} rejected — returned to ${skillLang || 'queue'}`,
            timestamp,
          });
        } else {
          pushActivity({
            category: 'QUEUED',
            callerTier,
            message: `Call #${callId} queued in ${skillLang || 'queue'}`,
            timestamp,
          });
        }
        return;
      }

      if (nextStatus === 'RINGING') {
        if (
          prevLogged?.status === 'RINGING' &&
          prevLogged.assignedAgentId &&
          prevLogged.assignedAgentId !== nextAgentId
        ) {
          if (recentTimeoutCallIdsRef.current.has(callId)) {
            recentTimeoutCallIdsRef.current.delete(callId);
            pushActivity({
              category: 'RINGING',
              callerTier,
              message: `Call #${callId} re-routed to ${agentLabel}`,
              timestamp,
            });
          } else {
            pushActivity({
              category: 'REJECTED',
              callerTier,
              message: `Call #${callId} rejected — reassigned to ${agentLabel}`,
              timestamp,
            });
          }
        } else {
          pushActivity({
            category: 'RINGING',
            callerTier,
            message: `Call #${callId} assigned & ringing on ${agentLabel}`,
            timestamp,
          });
        }
        return;
      }

      if (nextStatus === 'CONNECTED') {
        pushActivity({
          category: 'CONNECTED',
          callerTier,
          message: `Call #${callId} accepted & connected with ${agentLabel}`,
          timestamp,
        });
        return;
      }

      if (nextStatus === 'COMPLETED') {
        pushActivity({
          category: 'COMPLETED',
          callerTier,
          message: `Call #${callId} ended (${agentLabel})`,
          timestamp,
        });
        return;
      }

      if (nextStatus === 'MISSED' || nextStatus === 'REJECTED') {
        pushActivity({
          category: 'REJECTED',
          callerTier,
          message: `Call #${callId} marked ${nextStatus}`,
          timestamp,
        });
      }
    }

    function handleConnect() {
      if (isMounted) {
        setIsSocketConnected(true);
      }
      refreshHealth();
      syncAllState();
    }

    function handleDisconnect() {
      if (isMounted) {
        setIsSocketConnected(false);
      }
      refreshHealth();
    }

    function handleConnectError() {
      if (isMounted) {
        setIsSocketConnected(false);
      }
      refreshHealth();
    }

    function handleIncomingCallAssigned(payload) {
      if (!isMounted || !payload?.callId) return;
      const callId = Number(payload.callId);
      joinCallRoom(callId);
      setRingMetaByCallId((prev) => ({
        ...prev,
        [callId]: payload,
      }));
    }

    function handleCallRingCancelled(payload) {
      if (!isMounted || !payload?.callId) return;
      const callId = Number(payload.callId);
      clearRingMeta(callId);

      if (payload.reason === 'RING_TIMEOUT') {
        recentTimeoutCallIdsRef.current.add(callId);
        const agentLabel =
          agentNameMapRef.current[payload.agentId] ||
          `Agent #${payload.agentId}`;
        pushActivity({
          category: 'TIMEOUT',
          message: `15s ring timeout on ${agentLabel} — Call #${callId} re-queued`,
          timestamp: payload.cancelledAt,
        });
      }
    }

    function handleCallStatusUpdated(payload) {
      if (!isMounted || !payload?.callId) return;
      const callId = Number(payload.callId);

      recordCallTransition(payload);

      if (payload.status && payload.status !== 'RINGING') {
        clearRingMeta(callId);
      }

      const exists = callsRef.current.some((c) => Number(c.id) === callId);
      if (exists) {
        setCalls((prevCalls) =>
          prevCalls.map((call) =>
            Number(call.id) === callId
              ? applySocketPayloadToCall(
                  call,
                  payload,
                  agentNameMapRef.current
                )
              : call
          )
        );
        return;
      }

      pendingSocketUpdatesRef.current.set(callId, payload);

      if (!pendingHydrateTimersRef.current.has(callId)) {
        const timer = setTimeout(async () => {
          pendingHydrateTimersRef.current.delete(callId);
          if (!isMounted) return;

          const alreadyAdded = callsRef.current.some(
            (c) => Number(c.id) === callId
          );
          if (alreadyAdded) return;

          try {
            const hydratedCall = await getCallById(callId);
            if (!isMounted || !hydratedCall) return;
            joinCallRoom(callId);
            mergeCalls([hydratedCall]);
          } catch {
            pendingSocketUpdatesRef.current.delete(callId);
          }
        }, 200);

        pendingHydrateTimersRef.current.set(callId, timer);
      }
    }

    function handleDashboardMetricsUpdated() {
      if (!isMounted) return;
      refreshQueues();
    }

    function handleCallAiAnalysisReady(payload) {
      if (!isMounted || !payload?.call_id) return;
      const callId = Number(payload.call_id);

      setCalls((prevCalls) => {
        let found = false;
        const nextCalls = prevCalls.map((call) => {
          if (Number(call.id) !== callId) return call;
          found = true;
          return {
            ...call,
            caller_name: payload.caller_name || call.caller_name,
            caller_tier: payload.caller_tier || call.caller_tier,
            required_skill: payload.required_skill || call.required_skill,
            assigned_agent_name:
              payload.agent_name || call.assigned_agent_name || null,
            transcript: payload.transcript ?? call.transcript,
            ai_summary: payload.ai_summary ?? call.ai_summary,
            sentiment: payload.sentiment ?? call.sentiment,
            action_items: payload.action_items ?? call.action_items,
            analyzed_at: payload.analyzed_at || new Date().toISOString(),
          };
        });

        if (found) return nextCalls;

        return [
          {
            id: callId,
            caller_name: payload.caller_name || `Caller #${callId}`,
            caller_tier: payload.caller_tier || 'REGULAR',
            required_skill: payload.required_skill || 'SUPPORT',
            assigned_agent_name: payload.agent_name || null,
            status: 'COMPLETED',
            transcript: payload.transcript || '',
            ai_summary: payload.ai_summary || '',
            sentiment: payload.sentiment || 'CALM',
            action_items: payload.action_items || [],
            ended_at: payload.analyzed_at || new Date().toISOString(),
            analyzed_at: payload.analyzed_at || new Date().toISOString(),
          },
          ...nextCalls,
        ];
      });
    }

    function handleAgentStatusUpdated(payload) {
      if (!isMounted || !payload?.agentId) return;

      const agentId = Number(payload.agentId);
      const prevStatus = lastLoggedAgentStatusRef.current.get(agentId);
      if (prevStatus !== payload.status) {
        lastLoggedAgentStatusRef.current.set(agentId, payload.status);
        const agentName = payload.name || `Agent #${agentId}`;

        if (payload.status === 'WRAP_UP') {
          pushActivity({
            category: 'WRAP_UP',
            message: `${agentName} entered 5s WRAP_UP cooldown`,
            timestamp: payload.updatedAt,
          });
        } else if (payload.status === 'AVAILABLE' && prevStatus === 'WRAP_UP') {
          pushActivity({
            category: 'AVAILABLE',
            message: `${agentName} finished WRAP_UP — now AVAILABLE`,
            timestamp: payload.updatedAt,
          });
        } else if (
          (payload.status === 'AVAILABLE' && prevStatus === 'OFFLINE') ||
          (payload.status === 'OFFLINE' && prevStatus === 'AVAILABLE')
        ) {
          pushActivity({
            category: payload.status,
            message: `${agentName} switched ${payload.status}`,
            timestamp: payload.updatedAt,
          });
        }
      }

      upsertAgents([
        {
          id: payload.agentId,
          name: payload.name,
          status: payload.status,
          active_calls_count: payload.activeCallsCount,
          total_calls_handled: payload.totalCallsHandled,
          last_call_ended_at: payload.lastCallEndedAt,
          updated_at: payload.updatedAt,
        },
      ]);
    }

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('incoming_call_assigned', handleIncomingCallAssigned);
    socket.on('call_ring_cancelled', handleCallRingCancelled);
    socket.on('call_status_updated', handleCallStatusUpdated);
    socket.on('call_ai_analysis_ready', handleCallAiAnalysisReady);
    socket.on('dashboard_metrics_updated', handleDashboardMetricsUpdated);
    socket.on('agent_status_updated', handleAgentStatusUpdated);

    refreshHealth();
    syncAllState();
    const healthInterval = setInterval(refreshHealth, 15000);

    return () => {
      isMounted = false;
      clearInterval(healthInterval);
      for (const timer of pendingHydrateTimersRef.current.values()) {
        clearTimeout(timer);
      }
      pendingHydrateTimersRef.current.clear();

      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('incoming_call_assigned', handleIncomingCallAssigned);
      socket.off('call_ring_cancelled', handleCallRingCancelled);
      socket.off('call_status_updated', handleCallStatusUpdated);
      socket.off('call_ai_analysis_ready', handleCallAiAnalysisReady);
      socket.off('dashboard_metrics_updated', handleDashboardMetricsUpdated);
      socket.off('agent_status_updated', handleAgentStatusUpdated);
    };
  }, [clearRingMeta, mergeCalls, pushActivity, refreshQueues, upsertAgents]);

  const handleToggleAgentStatus = useCallback(
    async (agentId, nextStatus) => {
      const updated = await updateAgentStatus(agentId, nextStatus);
      upsertAgents([updated]);
      if (updated?.auto_assigned_call) {
        joinCallRoom(updated.auto_assigned_call.id);
        mergeCalls([
          {
            ...updated.auto_assigned_call,
            assigned_agent_name: updated.name,
            queue_position: null,
          },
        ]);
      }
      void refreshQueues();
    },
    [mergeCalls, refreshQueues, upsertAgents]
  );

  const handleSetAllOnline = useCallback(async () => {
    const offlineAgents = agentsRef.current.filter(
      (agent) => agent.status === 'OFFLINE'
    );
    if (offlineAgents.length === 0) return;

    const results = await Promise.all(
      offlineAgents.map((agent) => updateAgentStatus(agent.id, 'AVAILABLE'))
    );

    upsertAgents(results);
    const assignedCalls = results
      .filter((agentRes) => agentRes?.auto_assigned_call)
      .map((agentRes) => {
        joinCallRoom(agentRes.auto_assigned_call.id);
        return {
          ...agentRes.auto_assigned_call,
          assigned_agent_name: agentRes.name,
          queue_position: null,
        };
      });

    if (assignedCalls.length > 0) {
      mergeCalls(assignedCalls);
    }
    void refreshQueues();
  }, [mergeCalls, refreshQueues, upsertAgents]);

  const handleAcceptCall = useCallback(
    async (callId) => {
      const result = await acceptCall(callId);
      clearRingMeta(callId);
      if (result?.agent) {
        upsertAgents([result.agent]);
      }
      if (result?.call) {
        mergeCalls([
          {
            ...result.call,
            assigned_agent_name: result.agent?.name || null,
            queue_position: null,
          },
        ]);
      }
    },
    [clearRingMeta, mergeCalls, upsertAgents]
  );

  const handleRejectCall = useCallback(
    async (callId) => {
      const result = await rejectCall(callId);
      clearRingMeta(callId);

      const agentsToUpdate = [];
      if (result?.rejected_by_agent) {
        agentsToUpdate.push(result.rejected_by_agent);
      }
      if (result?.reassigned && result?.assigned_agent) {
        agentsToUpdate.push(result.assigned_agent);
      }
      if (agentsToUpdate.length > 0) {
        upsertAgents(agentsToUpdate);
      }

      if (result?.call) {
        if (result.reassigned && result.assigned_agent) {
          mergeCalls([
            {
              ...result.call,
              assigned_agent_name: result.assigned_agent.name,
              queue_position: null,
            },
          ]);
        } else {
          mergeCalls([
            {
              ...result.call,
              assigned_agent_name: null,
              queue_position: result.queue?.position ?? null,
            },
          ]);
        }
      }
      void refreshQueues();
    },
    [clearRingMeta, mergeCalls, refreshQueues, upsertAgents]
  );

  const handleEndCall = useCallback(
    async (callId) => {
      const result = await endCall(callId);
      clearRingMeta(callId);
      if (result?.agent) {
        upsertAgents([result.agent]);
      }
      if (result?.call) {
        mergeCalls([
          {
            ...result.call,
            assigned_agent_name: result.agent?.name || null,
            queue_position: null,
          },
        ]);
      }
    },
    [clearRingMeta, mergeCalls, upsertAgents]
  );

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <Header
        isSocketConnected={isSocketConnected}
        isApiHealthy={isApiHealthy}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6">
        {activeTab === 'analytics' ? (
          <AnalyticsView />
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Column: Caller Simulator & Live Queue (Step 4.2) */}
          <section
            aria-labelledby="heading-caller-queue"
            className="flex flex-col rounded-xl border border-slate-800/90 bg-slate-900 p-5 shadow-lg shadow-black/20 lg:col-span-4"
          >
            <div className="mb-4 flex items-center gap-2.5 border-b border-slate-800 pb-3.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/70 text-sky-400">
                <PhoneIncoming className="h-4 w-4" aria-hidden="true" />
              </div>
              <h2
                id="heading-caller-queue"
                className="text-sm font-semibold tracking-tight text-slate-100"
              >
                Caller Simulator &amp; Live Queue
              </h2>
            </div>

            <div className="flex flex-1 flex-col gap-4">
              <CallerSimulator onCallsCreated={mergeCalls} />
              <LiveQueueList
                calls={calls}
                agentNameMap={agentNameMap}
                isLoading={isLoadingData}
              />
            </div>
          </section>

          {/* Center Column: Multi-Agent Live Console (Step 4.3) */}
          <section
            aria-labelledby="heading-agent-console"
            className="flex flex-col rounded-xl border border-slate-800/90 bg-slate-900 p-5 shadow-lg shadow-black/20 lg:col-span-5"
          >
            <div className="mb-4 flex items-center gap-2.5 border-b border-slate-800 pb-3.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/70 text-sky-400">
                <Headphones className="h-4 w-4" aria-hidden="true" />
              </div>
              <h2
                id="heading-agent-console"
                className="text-sm font-semibold tracking-tight text-slate-100"
              >
                Multi-Agent Console
              </h2>
            </div>

            <AgentConsole
              agents={agents}
              calls={calls}
              ringMetaByCallId={ringMetaByCallId}
              isLoading={isLoadingData}
              onToggleStatus={handleToggleAgentStatus}
              onSetAllOnline={handleSetAllOnline}
              onAcceptCall={handleAcceptCall}
              onRejectCall={handleRejectCall}
              onEndCall={handleEndCall}
            />
          </section>

          {/* Right Column: Supervisor Live KPIs (Step 4.4) */}
          <section
            aria-labelledby="heading-supervisor-kpis"
            className="flex flex-col rounded-xl border border-slate-800/90 bg-slate-900 p-5 shadow-lg shadow-black/20 lg:col-span-3"
          >
            <div className="mb-4 flex items-center gap-2.5 border-b border-slate-800 pb-3.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-800/70 text-sky-400">
                <BarChart3 className="h-4 w-4" aria-hidden="true" />
              </div>
              <h2
                id="heading-supervisor-kpis"
                className="text-sm font-semibold tracking-tight text-slate-100"
              >
                Supervisor Live KPIs
              </h2>
            </div>

            <SupervisorBoard
              calls={calls}
              agents={agents}
              queues={queues}
              activityFeed={activityFeed}
              onClearFeed={clearActivityFeed}
            />
          </section>
          </div>
        )}
      </main>
    </div>
  );
}
