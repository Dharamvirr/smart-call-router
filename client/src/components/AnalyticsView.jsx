import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Clock,
  PhoneCall,
  Sparkles,
  Timer,
} from 'lucide-react';
import CallHistoryTable from './CallHistoryTable';
import { getAnalyticsSummary, getCallHistory } from '../services/api';
import socket from '../services/socket';

const EMPTY_SUMMARY = {
  total_calls: 0,
  completed_calls: 0,
  missed_calls: 0,
  missed_rate_percent: 0,
  avg_wait_time_sec: 0,
  avg_handle_time_sec: 0,
  sentiment_breakdown: {
    CALM: 0,
    FRUSTRATED: 0,
    ESCALATION_NEEDED: 0,
  },
  skill_breakdown: [],
  agent_performance: [],
};

const SENTIMENT_BARS = [
  {
    key: 'CALM',
    label: 'CALM',
    textClass: 'text-emerald-300',
    fillColor: '#10b981',
    pillClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  },
  {
    key: 'FRUSTRATED',
    label: 'FRUSTRATED',
    textClass: 'text-amber-300',
    fillColor: '#f59e0b',
    pillClass: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  {
    key: 'ESCALATION_NEEDED',
    label: 'ESCALATION NEEDED',
    textClass: 'text-rose-300',
    fillColor: '#f43f5e',
    pillClass: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
];

export default function AnalyticsView() {
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [historyCalls, setHistoryCalls] = useState([]);
  const [filters, setFilters] = useState({
    search: '',
    skill: 'ALL',
    sentiment: 'ALL',
    tier: 'ALL',
  });
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);

  const hasLoadedRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(filters.search);
    }, 220);
    return () => clearTimeout(timer);
  }, [filters.search]);

  const activeQueryFilters = useMemo(
    () => ({
      search: debouncedSearch,
      skill: filters.skill,
      sentiment: filters.sentiment,
      tier: filters.tier,
      limit: 50,
    }),
    [debouncedSearch, filters.sentiment, filters.skill, filters.tier]
  );

  const loadAnalyticsAndHistory = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        if (hasLoadedRef.current) {
          setIsRefreshing(true);
        } else {
          setIsLoadingInitial(true);
        }
      }

      try {
        const [summaryData, historyData] = await Promise.all([
          getAnalyticsSummary(),
          getCallHistory(activeQueryFilters),
        ]);

        setSummary({
          ...EMPTY_SUMMARY,
          ...summaryData,
          sentiment_breakdown: {
            ...EMPTY_SUMMARY.sentiment_breakdown,
            ...(summaryData?.sentiment_breakdown || {}),
          },
          skill_breakdown: Array.isArray(summaryData?.skill_breakdown)
            ? summaryData.skill_breakdown
            : [],
          agent_performance: Array.isArray(summaryData?.agent_performance)
            ? summaryData.agent_performance
            : [],
        });
        setHistoryCalls(Array.isArray(historyData) ? historyData : []);
        setErrorMessage(null);
        hasLoadedRef.current = true;
      } catch (err) {
        setErrorMessage(
          err.response?.data?.error ||
            err.message ||
            'Failed to load call analytics and history.'
        );
      } finally {
        setIsLoadingInitial(false);
        setIsRefreshing(false);
      }
    },
    [activeQueryFilters]
  );

  useEffect(() => {
    loadAnalyticsAndHistory();
  }, [loadAnalyticsAndHistory]);

  useEffect(() => {
    function handleAiAnalysisReady() {
      loadAnalyticsAndHistory({ silent: true });
    }

    socket.on('call_ai_analysis_ready', handleAiAnalysisReady);
    return () => {
      socket.off('call_ai_analysis_ready', handleAiAnalysisReady);
    };
  }, [loadAnalyticsAndHistory]);

  function handleFilterChange(key, value) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  const maxAgentCalls = useMemo(() => {
    if (!summary.agent_performance.length) return 1;
    return Math.max(
      1,
      ...summary.agent_performance.map((item) => Number(item.calls_handled) || 0)
    );
  }, [summary.agent_performance]);

  const totalAnalyzedSentiments = useMemo(() => {
    const b = summary.sentiment_breakdown;
    return (b.CALM || 0) + (b.FRUSTRATED || 0) + (b.ESCALATION_NEEDED || 0);
  }, [summary.sentiment_breakdown]);

  return (
    <div className="space-y-5">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300"
        >
          {errorMessage}
        </div>
      )}

      {/* Top 4 Historical KPI Cards */}
      <section aria-label="Historical performance KPIs">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800/90 bg-slate-900 p-4 shadow-lg shadow-black/20">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-400">
              <span>Total Calls Processed</span>
              <PhoneCall className="h-4 w-4 text-sky-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-100">
              {summary.total_calls}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {summary.completed_calls} completed in PostgreSQL
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900 p-4 shadow-lg shadow-black/20">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-400">
              <span>Avg Wait Time</span>
              <Clock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-100">
              {summary.avg_wait_time_sec}s
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              Queue entry to agent connect
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900 p-4 shadow-lg shadow-black/20">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-400">
              <span>Avg Handle Time (AHT)</span>
              <Timer className="h-4 w-4 text-purple-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-100">
              {summary.avg_handle_time_sec}s
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              Mean connected call duration
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-900 p-4 shadow-lg shadow-black/20">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-400">
              <span>Missed Call Rate</span>
              <AlertTriangle
                className={`h-4 w-4 ${
                  summary.missed_rate_percent > 10
                    ? 'text-rose-400'
                    : 'text-amber-400'
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold tabular-nums text-slate-100">
              {summary.missed_rate_percent}%
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {summary.missed_calls} missed across all calls
            </p>
          </div>
        </div>
      </section>

      {/* Visual Breakdown Row */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Agent Leaderboard Card */}
        <section
          aria-labelledby="heading-agent-leaderboard"
          className="rounded-xl border border-slate-800/90 bg-slate-900 p-5 shadow-lg shadow-black/20"
        >
          <div className="mb-4 flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Award className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2
                id="heading-agent-leaderboard"
                className="text-sm font-semibold tracking-tight text-slate-100"
              >
                Agent Leaderboard
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500">
              {summary.agent_performance.length} agents
            </span>
          </div>

          {summary.agent_performance.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-500">
              No agent performance metrics recorded yet.
            </div>
          ) : (
            <ul className="space-y-3">
              {summary.agent_performance.map((agent, index) => {
                const callsHandled = Number(agent.calls_handled) || 0;
                const fillPct =
                  callsHandled === 0
                    ? 0
                    : Math.max(4, Math.round((callsHandled / maxAgentCalls) * 100));

                return (
                  <li
                    key={agent.agent_id}
                    className="rounded-lg border border-slate-800/90 bg-slate-950/70 px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-mono text-[11px] text-slate-500">
                          #{index + 1}
                        </span>
                        <span className="truncate font-semibold text-slate-100">
                          {agent.agent_name}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums">
                        <span className="text-sky-300">
                          {callsHandled} {callsHandled === 1 ? 'call' : 'calls'}
                        </span>
                        <span className="text-slate-400">
                          AHT {agent.avg_handle_time_sec}s
                        </span>
                      </div>
                    </div>

                    <progress
                      className="acd-progress mt-2 block h-1.5 w-full"
                      value={fillPct}
                      max={100}
                      aria-label={`${agent.agent_name}: ${callsHandled} calls handled`}
                      style={{
                        '--progress-track': '#1e293b',
                        '--progress-fill': callsHandled > 0 ? '#38bdf8' : '#334155',
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Sentiment & Skill Breakdown Card */}
        <section
          aria-labelledby="heading-sentiment-skill"
          className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-slate-900 p-5 shadow-lg shadow-black/20"
        >
          <div>
            <div className="mb-4 flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <h2
                  id="heading-sentiment-skill"
                  className="text-sm font-semibold tracking-tight text-slate-100"
                >
                  Sentiment &amp; Skill Breakdown
                </h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                {totalAnalyzedSentiments} AI analyzed
              </span>
            </div>

            <div className="space-y-3">
              {SENTIMENT_BARS.map((bar) => {
                const count = summary.sentiment_breakdown[bar.key] || 0;
                const pct =
                  totalAnalyzedSentiments > 0
                    ? Math.round((count / totalAnalyzedSentiments) * 100)
                    : 0;

                return (
                  <div
                    key={bar.key}
                    className="rounded-lg border border-slate-800/90 bg-slate-950/70 px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${bar.pillClass}`}
                      >
                        {bar.label}
                      </span>
                      <span className={`font-mono text-xs font-semibold tabular-nums ${bar.textClass}`}>
                        {count} ({pct}%)
                      </span>
                    </div>

                    <progress
                      className="acd-progress mt-2 block h-1.5 w-full"
                      value={pct}
                      max={100}
                      aria-label={`${bar.label} sentiment: ${pct}%`}
                      style={{
                        '--progress-track': '#1e293b',
                        '--progress-fill': bar.fillColor,
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 border-t border-slate-800 pt-3.5">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Volume by Required Skill
            </h3>
            {summary.skill_breakdown.length === 0 ? (
              <p className="text-xs text-slate-500">No skill distribution data yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {summary.skill_breakdown.map((entry) => (
                  <span
                    key={entry.skill}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-200"
                  >
                    <span className="font-semibold text-sky-300">{entry.skill}</span>
                    <span className="text-slate-500">•</span>
                    <span className="tabular-nums">{entry.count}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Filterable Call History Table */}
      <CallHistoryTable
        calls={historyCalls}
        filters={filters}
        isLoading={isLoadingInitial}
        isRefreshing={isRefreshing}
        onFilterChange={handleFilterChange}
        onRefresh={() => loadAnalyticsAndHistory()}
      />
    </div>
  );
}
