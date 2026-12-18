import { useEffect, useMemo, useState } from 'react';
import { Loader2, Power } from 'lucide-react';
import AgentCard from './AgentCard';

const ACTIVE_AGENT_TIMERS = new Set(['RINGING', 'ON_CALL', 'WRAP_UP']);

export default function AgentConsole({
  agents,
  calls,
  ringMetaByCallId,
  isLoading,
  onToggleStatus,
  onSetAllOnline,
  onAcceptCall,
  onRejectCall,
  onEndCall,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isSettingAllOnline, setIsSettingAllOnline] = useState(false);
  const [bulkError, setBulkError] = useState(null);

  const needsLiveTick = useMemo(
    () => agents.some((agent) => ACTIVE_AGENT_TIMERS.has(agent.status)),
    [agents]
  );

  useEffect(() => {
    if (!needsLiveTick) return undefined;

    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 200);

    return () => clearInterval(interval);
  }, [needsLiveTick]);

  const summary = useMemo(() => {
    const counts = {
      AVAILABLE: 0,
      RINGING: 0,
      ON_CALL: 0,
      WRAP_UP: 0,
      OFFLINE: 0,
    };
    for (const agent of agents) {
      if (counts[agent.status] !== undefined) {
        counts[agent.status] += 1;
      }
    }
    return counts;
  }, [agents]);

  const activeCallByAgentId = useMemo(() => {
    const map = new Map();
    for (const call of calls) {
      if (
        call.assigned_agent_id &&
        (call.status === 'ON_CALL' ||
          call.status === 'RINGING' ||
          call.status === 'CONNECTED')
      ) {
        const agentId = Number(call.assigned_agent_id);
        const existing = map.get(agentId);
        // Prefer CONNECTED over RINGING if somehow both appear momentarily
        if (!existing || call.status === 'CONNECTED') {
          map.set(agentId, call);
        }
      }
    }
    return map;
  }, [calls]);

  async function handleSetAllOnline() {
    if (isSettingAllOnline || summary.OFFLINE === 0) return;
    setIsSettingAllOnline(true);
    setBulkError(null);
    try {
      await onSetAllOnline();
    } catch (error) {
      setBulkError(
        error.response?.data?.error ||
          error.message ||
          'Failed to bring all agents online.'
      );
    } finally {
      setIsSettingAllOnline(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Compact Live Summary Bar + Set All Online */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-800 bg-slate-950/75 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            Available: <strong className="font-mono">{summary.AVAILABLE}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-amber-300">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
            Ringing: <strong className="font-mono">{summary.RINGING}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-sky-300">
            <span className="h-1.5 w-1.5 rounded-full bg-sky-400" aria-hidden="true" />
            On Call: <strong className="font-mono">{summary.ON_CALL}</strong>
          </span>
          {summary.WRAP_UP > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-purple-500/30 bg-purple-500/10 px-2 py-1 text-purple-300">
              <span className="h-1.5 w-1.5 rounded-full bg-purple-400" aria-hidden="true" />
              Wrap-Up: <strong className="font-mono">{summary.WRAP_UP}</strong>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
            Offline: <strong className="font-mono">{summary.OFFLINE}</strong>
          </span>
        </div>

        <button
          type="button"
          disabled={summary.OFFLINE === 0 || isSettingAllOnline}
          onClick={handleSetAllOnline}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {isSettingAllOnline ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>
            {isSettingAllOnline ? 'Bringing Online...' : 'Set All Online'}
          </span>
        </button>
      </div>

      {bulkError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {bulkError}
        </div>
      )}

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-8 text-xs text-slate-400">
          Loading agent desks...
        </div>
      ) : agents.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-8 text-xs text-slate-400">
          No seeded agents found in database.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
          {agents.map((agent) => {
            const activeCall = activeCallByAgentId.get(Number(agent.id)) || null;
            return (
              <AgentCard
                key={agent.id}
                agent={agent}
                activeCall={activeCall}
                ringMeta={
                  activeCall ? ringMetaByCallId[activeCall.id] || null : null
                }
                nowMs={nowMs}
                onToggleStatus={onToggleStatus}
                onAcceptCall={onAcceptCall}
                onRejectCall={onRejectCall}
                onEndCall={onEndCall}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
