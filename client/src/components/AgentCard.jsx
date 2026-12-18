import { useState } from 'react';
import {
  Check,
  Clock,
  Crown,
  Loader2,
  Phone,
  PhoneOff,
  Power,
  RotateCcw,
  X,
} from 'lucide-react';

const DEFAULT_RING_TIMEOUT_MS = 15000;
const WRAP_UP_DURATION_MS = 5000;

const BUSY_STATUSES = new Set(['RINGING', 'ON_CALL', 'WRAP_UP']);

const STATUS_STYLES = {
  AVAILABLE: {
    label: 'AVAILABLE',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    dotClass: 'bg-emerald-400',
    pulse: false,
  },
  RINGING: {
    label: 'RINGING',
    badgeClass: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
    dotClass: 'bg-amber-400',
    pulse: true,
  },
  ON_CALL: {
    label: 'ON CALL',
    badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    dotClass: 'bg-sky-400',
    pulse: false,
  },
  WRAP_UP: {
    label: 'WRAP UP',
    badgeClass: 'border-purple-500/40 bg-purple-500/15 text-purple-300',
    dotClass: 'bg-purple-400',
    pulse: false,
  },
  OFFLINE: {
    label: 'OFFLINE',
    badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
    dotClass: 'bg-rose-400',
    pulse: false,
  },
};

function formatDurationMMSS(startIso, nowMs) {
  if (!startIso) return '00:00';
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) return '00:00';
  const totalSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export default function AgentCard({
  agent,
  activeCall,
  ringMeta,
  nowMs,
  onToggleStatus,
  onAcceptCall,
  onRejectCall,
  onEndCall,
}) {
  const [busyAction, setBusyAction] = useState(null);
  const [actionError, setActionError] = useState(null);

  const statusStyle = STATUS_STYLES[agent.status] || STATUS_STYLES.OFFLINE;
  const isBusyStatus = BUSY_STATUSES.has(agent.status);
  const isOnline = agent.status !== 'OFFLINE';

  async function runCardAction(actionName, fn) {
    if (busyAction) return;
    setBusyAction(actionName);
    setActionError(null);
    try {
      await fn();
    } catch (error) {
      setActionError(
        error.response?.data?.error || error.message || 'Action failed.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  // Resolve ringing call details from either socket ringMeta or activeCall
  const ringingCallId = activeCall?.id || ringMeta?.callId;
  const ringingCallerName =
    activeCall?.caller_name ||
    ringMeta?.callerName ||
    (ringingCallId ? `Caller #${ringingCallId}` : 'Incoming Call');
  const ringingCallerTier =
    activeCall?.caller_tier || ringMeta?.callerTier || 'REGULAR';
  const ringingSkill = activeCall?.required_skill || ringMeta?.requiredSkill;
  const ringingLang = activeCall?.language || ringMeta?.language;
  const ringTimeoutMs = ringMeta?.ringTimeoutMs || DEFAULT_RING_TIMEOUT_MS;
  const ringStartRaw =
    (ringMeta && (!activeCall || Number(ringMeta.callId) === Number(activeCall.id))
      ? ringMeta.assignedAt
      : null) ||
    activeCall?.ringing_at ||
    agent.updated_at;
  const ringStartMs = ringStartRaw ? new Date(ringStartRaw).getTime() : nowMs;
  const elapsedRingMs = Number.isFinite(ringStartMs)
    ? Math.max(0, nowMs - ringStartMs)
    : 0;
  const remainingRingMs = Math.max(0, ringTimeoutMs - elapsedRingMs);
  const remainingRingSec = Math.ceil(remainingRingMs / 1000);

  // Resolve wrap-up cooldown countdown
  const wrapUpStartRaw = agent.last_call_ended_at || agent.updated_at;
  const wrapUpStartMs = wrapUpStartRaw
    ? new Date(wrapUpStartRaw).getTime()
    : nowMs;
  const elapsedWrapMs = Number.isFinite(wrapUpStartMs)
    ? Math.max(0, nowMs - wrapUpStartMs)
    : 0;
  const remainingWrapMs = Math.max(0, WRAP_UP_DURATION_MS - elapsedWrapMs);
  const remainingWrapSec = Math.ceil(remainingWrapMs / 1000);

  return (
    <article
      aria-label={`Agent ${agent.name}`}
      className={`flex flex-col justify-between rounded-xl border p-4 transition-colors ${
        agent.status === 'RINGING'
          ? 'border-amber-500/60 bg-amber-950/15 shadow-[0_0_18px_rgba(245,158,11,0.12)]'
          : agent.status === 'ON_CALL'
            ? 'border-sky-500/45 bg-sky-950/10'
            : agent.status === 'WRAP_UP'
              ? 'border-purple-500/40 bg-purple-950/10'
              : 'border-slate-800 bg-slate-950/75'
      }`}
    >
      <div>
        {/* Card Header: Name, Tier, Status, Online/Offline Toggle */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold text-slate-100">
                {agent.name}
              </h3>
              {agent.tier && (
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    agent.tier === 'L2'
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      : 'border-slate-700 bg-slate-800 text-slate-300'
                  }`}
                >
                  {agent.tier}
                </span>
              )}
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
              Handled: {agent.total_calls_handled ?? 0}
              {typeof agent.active_calls_count === 'number' &&
                ` • Active: ${agent.active_calls_count}`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide ${statusStyle.badgeClass}`}
            >
              {statusStyle.pulse ? (
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
                </span>
              ) : (
                <span
                  className={`h-2 w-2 rounded-full ${statusStyle.dotClass}`}
                  aria-hidden="true"
                />
              )}
              <span>{statusStyle.label}</span>
            </span>

            <button
              type="button"
              disabled={isBusyStatus || Boolean(busyAction)}
              onClick={() =>
                runCardAction('toggle', () =>
                  onToggleStatus(agent.id, isOnline ? 'OFFLINE' : 'AVAILABLE')
                )
              }
              title={
                isBusyStatus
                  ? `Cannot toggle status while ${agent.status}`
                  : isOnline
                    ? 'Switch agent offline'
                    : 'Bring agent online'
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                isOnline
                  ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-rose-500/50 hover:text-rose-300'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
              }`}
            >
              {busyAction === 'toggle' ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Power className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{isOnline ? 'Go Offline' : 'Go Online'}</span>
            </button>
          </div>
        </div>

        {/* Skills & Languages */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {(agent.skills || []).map((skill) => (
            <span
              key={skill}
              className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-300"
            >
              {skill}
            </span>
          ))}
          {(agent.languages || []).map((lang) => (
            <span
              key={lang}
              className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-400"
            >
              {lang}
            </span>
          ))}
        </div>
      </div>

      {/* Interactive Call Controls by Agent State */}
      {agent.status === 'RINGING' && (
        <div className="mt-3.5 rounded-lg border border-amber-500/45 bg-slate-950/90 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                  Incoming Call
                </span>
                {ringingCallId && (
                  <span className="font-mono text-[10px] text-slate-500">
                    #{ringingCallId}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm font-semibold text-slate-100">
                {ringingCallerName}
              </p>
            </div>

            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                ringingCallerTier === 'VIP'
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              {ringingCallerTier === 'VIP' && (
                <Crown className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{ringingCallerTier}</span>
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {ringingSkill && (
                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {ringingSkill}
                </span>
              )}
              {ringingLang && (
                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {ringingLang}
                </span>
              )}
            </div>

            <span className="font-mono text-xs font-semibold tabular-nums text-amber-300">
              {remainingRingSec}s left
            </span>
          </div>

          <progress
            className="acd-progress mt-2 block h-1.5 w-full"
            value={remainingRingMs}
            max={ringTimeoutMs}
            aria-label={`Ring timeout countdown: ${remainingRingSec} seconds remaining`}
            style={{
              '--progress-track': '#1e293b',
              '--progress-fill': remainingRingSec <= 5 ? '#f43f5e' : '#f59e0b',
            }}
          />

          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!ringingCallId || Boolean(busyAction)}
              onClick={() =>
                runCardAction('accept', () =>
                  onAcceptCall(ringingCallId, agent.id)
                )
              }
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busyAction === 'accept' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Accept</span>
            </button>

            <button
              type="button"
              disabled={!ringingCallId || Boolean(busyAction)}
              onClick={() =>
                runCardAction('reject', () =>
                  onRejectCall(ringingCallId, agent.id)
                )
              }
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busyAction === 'reject' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Reject</span>
            </button>
          </div>
        </div>
      )}

      {agent.status === 'ON_CALL' && (
        <div className="mt-3.5 rounded-lg border border-sky-500/40 bg-slate-950/90 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Phone className="h-3 w-3 text-sky-400" aria-hidden="true" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                  Active Call
                </span>
                {activeCall?.id && (
                  <span className="font-mono text-[10px] text-slate-500">
                    #{activeCall.id}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm font-semibold text-slate-100">
                {activeCall?.caller_name || 'Connected Caller'}
              </p>
            </div>

            {activeCall?.caller_tier && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  activeCall.caller_tier === 'VIP'
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                    : 'border-slate-700 bg-slate-800 text-slate-300'
                }`}
              >
                {activeCall.caller_tier === 'VIP' && (
                  <Crown className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{activeCall.caller_tier}</span>
              </span>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeCall?.required_skill && (
                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {activeCall.required_skill}
                </span>
              )}
              {activeCall?.language && (
                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {activeCall.language}
                </span>
              )}
            </div>

            <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold tabular-nums text-sky-300">
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span>
                {formatDurationMMSS(
                  activeCall?.connected_at || activeCall?.updated_at || agent.updated_at,
                  nowMs
                )}
              </span>
            </span>
          </div>

          <button
            type="button"
            disabled={!activeCall?.id || Boolean(busyAction)}
            onClick={() =>
              runCardAction('end', () => onEndCall(activeCall.id, agent.id))
            }
            className="mt-3 inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busyAction === 'end' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{busyAction === 'end' ? 'Ending Call...' : 'End Call'}</span>
          </button>
        </div>
      )}

      {agent.status === 'WRAP_UP' && (
        <div className="mt-3.5 rounded-lg border border-purple-500/35 bg-slate-950/85 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-purple-300">
              <RotateCcw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Wrap-Up Cooldown</span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-purple-300">
              {remainingWrapSec}s
            </span>
          </div>
          <progress
            className="acd-progress mt-2 block h-1.5 w-full"
            value={remainingWrapMs}
            max={WRAP_UP_DURATION_MS}
            aria-label={`Wrap-up cooldown: ${remainingWrapSec} seconds remaining`}
            style={{
              '--progress-track': '#1e293b',
              '--progress-fill': '#a855f7',
            }}
          />
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="mt-2.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300"
        >
          {actionError}
        </div>
      )}
    </article>
  );
}
