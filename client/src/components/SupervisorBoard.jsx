import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Crown,
  Gauge,
  Layers,
  PhoneCall,
  Sparkles,
  Trash2,
} from 'lucide-react';

const RECENT_COMPLETED_WINDOW_MS = 30 * 60 * 1000;
const REGULAR_TIER_SCORE_OFFSET = 1e13;

function formatTimeHHMMSS(isoOrMs) {
  const date = new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function parseQueueKey(queueKey) {
  const parts = String(queueKey || '').split(':');
  if (parts.length >= 3) {
    return { skill: parts[1], language: parts[2] };
  }
  return { skill: queueKey || 'UNKNOWN', language: '' };
}

function getEventBadgeStyle(category) {
  switch (category) {
    case 'RINGING':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    case 'CONNECTED':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'QUEUED':
      return 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300';
    case 'TIMEOUT':
    case 'REJECTED':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    case 'WRAP_UP':
      return 'border-purple-500/40 bg-purple-500/15 text-purple-300';
    case 'COMPLETED':
      return 'border-slate-700 bg-slate-800 text-slate-300';
    case 'AVAILABLE':
      return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
    default:
      return 'border-slate-700 bg-slate-800 text-slate-300';
  }
}

function getSentimentBadge(sentiment) {
  switch (String(sentiment || '').toUpperCase()) {
    case 'FRUSTRATED':
      return {
        label: 'FRUSTRATED',
        className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      };
    case 'ESCALATION_NEEDED':
      return {
        label: 'ESCALATION NEEDED',
        className: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
      };
    case 'CALM':
    default:
      return {
        label: 'CALM',
        className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      };
  }
}

function normalizeActionItems(actionItems) {
  if (Array.isArray(actionItems)) {
    return actionItems.filter((item) => typeof item === 'string' && item.trim());
  }
  if (typeof actionItems === 'string' && actionItems.trim()) {
    try {
      const parsed = JSON.parse(actionItems);
      if (Array.isArray(parsed)) {
        return parsed.filter((item) => typeof item === 'string' && item.trim());
      }
    } catch {
      return [actionItems.trim()];
    }
  }
  return [];
}

function normalizeSummaryText(aiSummary) {
  if (typeof aiSummary === 'string') return aiSummary.trim();
  if (aiSummary && typeof aiSummary === 'object' && typeof aiSummary.summary === 'string') {
    return aiSummary.summary.trim();
  }
  return '';
}

export default function SupervisorBoard({
  calls,
  agents,
  queues,
  activityFeed,
  onClearFeed,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasWaitingOrRinging = useMemo(
    () =>
      calls.some(
        (call) => call.status === 'QUEUED' || call.status === 'RINGING'
      ),
    [calls]
  );

  useEffect(() => {
    if (!hasWaitingOrRinging) return undefined;

    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => clearInterval(interval);
  }, [hasWaitingOrRinging]);

  const kpis = useMemo(() => {
    let activeCalls = 0;
    let queuedCalls = 0;
    const waitDurationsSec = [];

    for (const call of calls) {
      if (call.status === 'CONNECTED' || call.status === 'RINGING') {
        activeCalls += 1;
      }
      if (call.status === 'QUEUED') {
        queuedCalls += 1;
      }

      const queuedMs = new Date(call.queued_at || call.created_at).getTime();
      if (!Number.isFinite(queuedMs)) continue;

      if (call.status === 'QUEUED' || call.status === 'RINGING') {
        waitDurationsSec.push(Math.max(0, (nowMs - queuedMs) / 1000));
      } else if (call.status === 'CONNECTED' && call.connected_at) {
        const connectedMs = new Date(call.connected_at).getTime();
        if (Number.isFinite(connectedMs)) {
          waitDurationsSec.push(Math.max(0, (connectedMs - queuedMs) / 1000));
        }
      } else if (call.status === 'COMPLETED' && call.connected_at) {
        const connectedMs = new Date(call.connected_at).getTime();
        const endedMs = new Date(call.ended_at || call.connected_at).getTime();
        if (
          Number.isFinite(connectedMs) &&
          nowMs - endedMs <= RECENT_COMPLETED_WINDOW_MS
        ) {
          waitDurationsSec.push(Math.max(0, (connectedMs - queuedMs) / 1000));
        }
      }
    }

    const avgWaitSec =
      waitDurationsSec.length === 0
        ? 0
        : Math.round(
            waitDurationsSec.reduce((sum, val) => sum + val, 0) /
              waitDurationsSec.length
          );

    const onlineAgents = agents.filter((agent) => agent.status !== 'OFFLINE');
    const busyAgents = onlineAgents.filter(
      (agent) =>
        agent.status === 'ON_CALL' ||
        agent.status === 'RINGING' ||
        agent.status === 'WRAP_UP'
    );
    const utilizationPct =
      onlineAgents.length === 0
        ? 0
        : Math.round((busyAgents.length / onlineAgents.length) * 100);

    return {
      activeCalls,
      queuedCalls,
      avgWaitSec,
      utilizationPct,
      busyCount: busyAgents.length,
      onlineCount: onlineAgents.length,
    };
  }, [agents, calls, nowMs]);

  const queueBreakdown = useMemo(() => {
    const groups = new Map();

    for (const call of calls) {
      if (call.status !== 'QUEUED') continue;
      const skill = call.required_skill || 'UNKNOWN';
      const language = call.language || 'UNKNOWN';
      const key = `${skill}:${language}`;
      const existing = groups.get(key) || {
        key,
        skill,
        language,
        count: 0,
        hasVip: false,
      };
      existing.count += 1;
      if (call.caller_tier === 'VIP') {
        existing.hasVip = true;
      }
      groups.set(key, existing);
    }

    // Fallback/supplement from Redis queue endpoint if any queued calls aren't hydrated yet
    for (const queue of queues || []) {
      if (!queue?.depth || queue.depth <= 0) continue;
      const { skill, language } = parseQueueKey(queue.queueKey);
      const key = `${skill}:${language}`;
      if (!groups.has(key)) {
        const hasVip = Array.isArray(queue.calls)
          ? queue.calls.some(
              (entry) => Number(entry.score) < REGULAR_TIER_SCORE_OFFSET
            )
          : false;
        groups.set(key, {
          key,
          skill,
          language,
          count: queue.depth,
          hasVip,
        });
      }
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (a.hasVip !== b.hasVip) return a.hasVip ? -1 : 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.key.localeCompare(b.key);
    });
  }, [calls, queues]);

  const aiInsights = useMemo(() => {
    return calls
      .filter(
        (call) =>
          call.status === 'COMPLETED' &&
          normalizeSummaryText(call.ai_summary).length > 0
      )
      .sort((a, b) => {
        const timeA = new Date(
          a.ended_at || a.analyzed_at || a.updated_at || a.created_at || 0
        ).getTime();
        const timeB = new Date(
          b.ended_at || b.analyzed_at || b.updated_at || b.created_at || 0
        ).getTime();
        if (timeB !== timeA) return timeB - timeA;
        return Number(b.id || 0) - Number(a.id || 0);
      })
      .slice(0, 3);
  }, [calls]);

  const isQueueAlert = kpis.queuedCalls >= 3;
  const isQueueCritical = kpis.queuedCalls >= 5;

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* 1. 4 Real-Time KPI Cards (2x2 Grid) */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-400">
            <span>Active Calls</span>
            <PhoneCall className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-100">
            {kpis.activeCalls}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            Ringing + Connected
          </p>
        </div>

        <div
          className={`rounded-lg border p-3 transition-colors ${
            isQueueCritical
              ? 'border-rose-500/60 bg-rose-950/20'
              : isQueueAlert
                ? 'border-amber-500/60 bg-amber-950/20'
                : 'border-slate-800 bg-slate-950/75'
          }`}
        >
          <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-400">
            <span>Calls in Queue</span>
            {isQueueAlert ? (
              <AlertTriangle
                className={`h-3.5 w-3.5 ${
                  isQueueCritical ? 'text-rose-400' : 'text-amber-400'
                }`}
                aria-hidden="true"
              />
            ) : (
              <Layers className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
            )}
          </div>
          <p
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              isQueueCritical
                ? 'text-rose-300'
                : isQueueAlert
                  ? 'text-amber-300'
                  : 'text-slate-100'
            }`}
          >
            {kpis.queuedCalls}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            {isQueueCritical
              ? 'Critical queue surge'
              : isQueueAlert
                ? 'Elevated backlog'
                : 'Waiting in Redis'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-400">
            <span>Avg Wait Time</span>
            <Clock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-100">
            {kpis.avgWaitSec}s
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            Queued &amp; recent calls
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/75 p-3">
          <div className="flex items-center justify-between gap-1 text-[11px] font-medium text-slate-400">
            <span>Agent Utilization</span>
            <Gauge className="h-3.5 w-3.5 text-purple-400" aria-hidden="true" />
          </div>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-100">
            {kpis.utilizationPct}%
          </p>
          <progress
            className="acd-progress mt-1.5 block h-1.5 w-full"
            value={kpis.utilizationPct}
            max={100}
            aria-label={`Agent utilization: ${kpis.utilizationPct}%`}
            style={{
              '--progress-track': '#1e293b',
              '--progress-fill':
                kpis.utilizationPct >= 80
                  ? '#f59e0b'
                  : kpis.utilizationPct > 0
                    ? '#38bdf8'
                    : '#475569',
            }}
          />
          <p className="mt-1 text-[10px] text-slate-500">
            {kpis.busyCount}/{kpis.onlineCount} online busy
          </p>
        </div>
      </div>

      {/* 2. Live Queue Depth by Skill & Language */}
      <section
        aria-labelledby="heading-queue-breakdown"
        className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3
            id="heading-queue-breakdown"
            className="text-xs font-semibold uppercase tracking-wider text-slate-400"
          >
            Queue Depth by Skill &amp; Language
          </h3>
          <span className="font-mono text-[11px] text-slate-500">
            {queueBreakdown.length} active
          </span>
        </div>

        {queueBreakdown.length === 0 ? (
          <div className="flex items-center gap-2 rounded-md border border-dashed border-slate-800 bg-slate-900/40 px-3 py-2.5 text-xs text-emerald-300/90">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>All queues clear</span>
          </div>
        ) : (
          <ul className="space-y-2">
            {queueBreakdown.map((item) => (
              <li
                key={item.key}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-800/90 bg-slate-900/70 px-2.5 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate font-mono text-[11px] font-semibold text-slate-200">
                    {item.skill} • {item.language}
                  </span>
                  {item.hasVip && (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>VIP</span>
                    </span>
                  )}
                </div>

                <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-indigo-300">
                  {item.count} waiting
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 3. Live Routing Activity Feed */}
      <section
        aria-labelledby="heading-activity-feed"
        className="flex min-h-[180px] flex-col rounded-lg border border-slate-800 bg-slate-950/70 p-3.5"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <h3
              id="heading-activity-feed"
              className="text-xs font-semibold uppercase tracking-wider text-slate-400"
            >
              Routing Activity Feed
            </h3>
          </div>

          <button
            type="button"
            disabled={activityFeed.length === 0}
            onClick={onClearFeed}
            className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>Clear</span>
          </button>
        </div>

        {activityFeed.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-slate-800 bg-slate-900/30 p-4 text-center text-[11px] text-slate-500">
            Waiting for live routing events...
          </div>
        ) : (
          <ul
            aria-live="polite"
            className="max-h-[220px] space-y-2 overflow-y-auto pr-1"
          >
            {activityFeed.map((entry) => (
              <li
                key={entry.id}
                className="rounded-md border border-slate-800/80 bg-slate-900/60 px-2.5 py-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${getEventBadgeStyle(
                        entry.category
                      )}`}
                    >
                      {entry.category}
                    </span>
                    {entry.callerTier === 'VIP' && (
                      <span className="inline-flex items-center gap-0.5 rounded border border-amber-400/50 bg-amber-500/15 px-1 py-0.5 font-mono text-[9px] font-semibold text-amber-300">
                        <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                        VIP
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-slate-500">
                    {formatTimeHHMMSS(entry.timestamp)}
                  </span>
                </div>
                <p className="mt-1 leading-snug text-slate-300">
                  {entry.message}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 4. Latest AI Call Insights (Gemini Post-Call Intelligence) */}
      <section
        aria-labelledby="heading-ai-insights"
        className="flex flex-col rounded-lg border border-slate-800 bg-slate-950/70 p-3.5"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
            <h3
              id="heading-ai-insights"
              className="text-xs font-semibold uppercase tracking-wider text-slate-400"
            >
              Latest AI Call Insights
            </h3>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            {aiInsights.length}/3
          </span>
        </div>

        {aiInsights.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-800 bg-slate-900/30 p-4 text-center text-[11px] text-slate-500">
            End a connected call to generate live Gemini summary, sentiment &amp; action items.
          </div>
        ) : (
          <ul className="space-y-2.5" aria-live="polite">
            {aiInsights.map((call) => {
              const summaryText = normalizeSummaryText(call.ai_summary);
              const sentimentBadge = getSentimentBadge(call.sentiment);
              const actionItems = normalizeActionItems(call.action_items);

              return (
                <li
                  key={call.id}
                  className="rounded-md border border-slate-800/90 bg-slate-900/65 p-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-semibold text-slate-100">
                          {call.caller_name || `Caller #${call.id}`}
                        </span>
                        {call.caller_tier === 'VIP' && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-400/50 bg-amber-500/15 px-1 py-0.5 font-mono text-[9px] font-semibold text-amber-300">
                            <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                            VIP
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                        #{call.id} • {call.required_skill}
                        {call.assigned_agent_name ? ` • ${call.assigned_agent_name}` : ''}
                      </p>
                    </div>

                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${sentimentBadge.className}`}
                    >
                      {sentimentBadge.label}
                    </span>
                  </div>

                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-300">
                    {summaryText}
                  </p>

                  {actionItems.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-slate-400">
                      {actionItems.map((item, idx) => (
                        <li key={`${call.id}-action-${idx}`} className="leading-snug">
                          {item}
                        </li>
                      ))}
                    </ul>
                  )}

                  {call.transcript && (
                    <details className="group mt-2 border-t border-slate-800/80 pt-1.5">
                      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 [&::-webkit-details-marker]:hidden">
                        <ChevronDown
                          className="h-3.5 w-3.5 shrink-0 -rotate-90 transition-transform duration-150 group-open:rotate-0"
                          aria-hidden="true"
                        />
                        <span>View Transcript</span>
                      </summary>
                      <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded border border-slate-800 bg-slate-950/90 p-2 font-mono text-[10px] leading-relaxed text-slate-300">
                        {call.transcript}
                      </pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
