import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Crown,
  Hourglass,
  PhoneCall,
  PhoneMissed,
  Radio,
} from 'lucide-react';

const ACTIVE_STATUSES = new Set(['QUEUED', 'RINGING', 'CONNECTED']);
const COMPLETED_STATUSES = new Set(['COMPLETED', 'MISSED', 'REJECTED']);

const FILTER_OPTIONS = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'ALL', label: 'All' },
];

const STATUS_SORT_RANK = {
  RINGING: 0,
  QUEUED: 1,
  CONNECTED: 2,
  COMPLETED: 3,
  MISSED: 4,
  REJECTED: 5,
};

function formatWaitDuration(call, nowMs) {
  const startRaw = call.queued_at || call.created_at;
  if (!startRaw) return '00:00';

  const startMs = new Date(startRaw).getTime();
  if (!Number.isFinite(startMs)) return '00:00';

  let endMs = nowMs;
  if (call.status === 'CONNECTED') {
    const connectedMs = new Date(
      call.connected_at || call.updated_at || nowMs
    ).getTime();
    endMs = Number.isFinite(connectedMs) ? connectedMs : nowMs;
  } else if (COMPLETED_STATUSES.has(call.status)) {
    const stoppedMs = new Date(
      call.connected_at || call.ended_at || call.updated_at || nowMs
    ).getTime();
    endMs = Number.isFinite(stoppedMs) ? stoppedMs : nowMs;
  }

  const totalSeconds = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function getStatusPresentation(call, agentNameMap) {
  const agentName =
    call.assigned_agent_name ||
    (call.assigned_agent_id ? agentNameMap[call.assigned_agent_id] : null);
  const agentLabel =
    agentName ||
    (call.assigned_agent_id ? `Agent #${call.assigned_agent_id}` : 'Assigned');

  switch (call.status) {
    case 'QUEUED':
      return {
        label: call.queue_position
          ? `QUEUED #${call.queue_position}`
          : 'QUEUED',
        className: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
        Icon: Hourglass,
        pulse: false,
      };
    case 'RINGING':
      return {
        label: `RINGING • ${agentLabel}`,
        className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
        Icon: Radio,
        pulse: true,
      };
    case 'CONNECTED':
      return {
        label: `CONNECTED • ${agentLabel}`,
        className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
        Icon: PhoneCall,
        pulse: false,
      };
    case 'COMPLETED':
      return {
        label: agentName ? `COMPLETED • ${agentName}` : 'COMPLETED',
        className: 'border-slate-700 bg-slate-800/80 text-slate-300',
        Icon: CheckCircle2,
        pulse: false,
      };
    case 'MISSED':
    case 'REJECTED':
      return {
        label: call.status,
        className: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
        Icon: PhoneMissed,
        pulse: false,
      };
    default:
      return {
        label: call.status || 'UNKNOWN',
        className: 'border-slate-700 bg-slate-800 text-slate-300',
        Icon: Hourglass,
        pulse: false,
      };
  }
}

export default function LiveQueueList({
  calls,
  agentNameMap,
  isLoading,
}) {
  const [filter, setFilter] = useState('ACTIVE');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasTickingCalls = useMemo(
    () =>
      calls.some(
        (call) => call.status === 'QUEUED' || call.status === 'RINGING'
      ),
    [calls]
  );

  useEffect(() => {
    if (!hasTickingCalls) return undefined;

    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => clearInterval(interval);
  }, [hasTickingCalls]);

  const counts = useMemo(() => {
    let active = 0;
    let completed = 0;
    for (const call of calls) {
      if (ACTIVE_STATUSES.has(call.status)) active += 1;
      else if (COMPLETED_STATUSES.has(call.status)) completed += 1;
    }
    return {
      ACTIVE: active,
      COMPLETED: completed,
      ALL: calls.length,
    };
  }, [calls]);

  const visibleCalls = useMemo(() => {
    const filtered = calls.filter((call) => {
      if (filter === 'ACTIVE') return ACTIVE_STATUSES.has(call.status);
      if (filter === 'COMPLETED') return COMPLETED_STATUSES.has(call.status);
      return true;
    });

    return [...filtered].sort((a, b) => {
      const aActive = ACTIVE_STATUSES.has(a.status);
      const bActive = ACTIVE_STATUSES.has(b.status);

      if (aActive !== bActive) return aActive ? -1 : 1;

      if (aActive && bActive) {
        const aVip = a.caller_tier === 'VIP';
        const bVip = b.caller_tier === 'VIP';
        if (aVip !== bVip) return aVip ? -1 : 1;

        const aRank = STATUS_SORT_RANK[a.status] ?? 99;
        const bRank = STATUS_SORT_RANK[b.status] ?? 99;
        if (aRank !== bRank) return aRank - bRank;

        if (a.status === 'QUEUED' && b.status === 'QUEUED') {
          const posA = a.queue_position ?? Number.MAX_SAFE_INTEGER;
          const posB = b.queue_position ?? Number.MAX_SAFE_INTEGER;
          if (posA !== posB) return posA - posB;
        }
      }

      const timeA = new Date(a.queued_at || a.created_at || 0).getTime();
      const timeB = new Date(b.queued_at || b.created_at || 0).getTime();
      if (timeB !== timeA) return timeB - timeA;
      return (b.id || 0) - (a.id || 0);
    });
  }, [calls, filter]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Live Queue &amp; Calls
        </h3>

        <div className="flex items-center gap-1" role="group" aria-label="Call list filter">
          {FILTER_OPTIONS.map(({ key, label }) => {
            const isSelected = filter === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setFilter(key)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                  isSelected
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span>{label}</span>
                <span className="font-mono text-[10px] opacity-80">
                  {counts[key]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-6 text-xs text-slate-400">
          Loading active calls and queues...
        </div>
      ) : visibleCalls.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center">
          <p className="text-xs font-medium text-slate-300">
            No {filter === 'ALL' ? '' : filter.toLowerCase()} calls right now
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Use Place Call or Burst Test (8 Calls) above to simulate traffic.
          </p>
        </div>
      ) : (
        <ul className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
          {visibleCalls.map((call) => {
            const isVip = call.caller_tier === 'VIP';
            const isActive = ACTIVE_STATUSES.has(call.status);
            const isTicking =
              call.status === 'QUEUED' || call.status === 'RINGING';
            const waitTime = formatWaitDuration(call, nowMs);
            const statusInfo = getStatusPresentation(call, agentNameMap);
            const StatusIcon = statusInfo.Icon;

            return (
              <li
                key={call.id}
                className={`rounded-lg border p-3 transition-colors ${
                  isVip && isActive
                    ? 'border-amber-500/40 bg-amber-950/15'
                    : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-slate-100">
                        {call.caller_name || `Caller #${call.id}`}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-500">
                        #{call.id}
                      </span>
                    </div>
                  </div>

                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
                      isVip
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                        : 'border-slate-700 bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    {isVip && <Crown className="h-3 w-3" aria-hidden="true" />}
                    <span>{call.caller_tier || 'REGULAR'}</span>
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-300">
                      {call.required_skill}
                    </span>
                    <span className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-400">
                      {call.language}
                    </span>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1 font-mono text-xs tabular-nums ${
                      isTicking ? 'text-slate-200' : 'text-slate-400'
                    }`}
                    title="Wait time since queued"
                  >
                    <Clock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    <span>{waitTime}</span>
                  </div>
                </div>

                <div className="mt-2.5">
                  <span
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${statusInfo.className}`}
                  >
                    {statusInfo.pulse ? (
                      <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-sky-400" />
                      </span>
                    ) : (
                      <StatusIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{statusInfo.label}</span>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
