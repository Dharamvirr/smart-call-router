import { Fragment, useId, useState } from 'react';
import {
  ChevronDown,
  Crown,
  FileText,
  ListChecks,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';

const SKILL_OPTIONS = ['ALL', 'FNO', 'KYC', 'ORDERS', 'PAYMENTS'];
const SENTIMENT_OPTIONS = ['ALL', 'CALM', 'FRUSTRATED', 'ESCALATION_NEEDED'];
const TIER_OPTIONS = ['ALL', 'VIP', 'REGULAR'];

function formatDurationMMSS(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) {
    return '—';
  }
  const totalSec = Math.max(0, Math.round(Number(seconds)));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function formatWaitTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) {
    return '—';
  }
  return `${Number(seconds)}s`;
}

function getStatusBadgeClass(status) {
  switch (status) {
    case 'COMPLETED':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'CONNECTED':
      return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
    case 'RINGING':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    case 'QUEUED':
      return 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300';
    case 'MISSED':
    case 'REJECTED':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    default:
      return 'border-slate-700 bg-slate-800 text-slate-300';
  }
}

function getSentimentBadge(sentiment) {
  switch (String(sentiment || '').toUpperCase()) {
    case 'CALM':
      return {
        label: 'CALM',
        className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      };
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
    default:
      return null;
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

export default function CallHistoryTable({
  calls,
  filters,
  isLoading,
  isRefreshing,
  onFilterChange,
  onRefresh,
}) {
  const [expandedCallIds, setExpandedCallIds] = useState(() => new Set());

  const searchInputId = useId();
  const skillSelectId = useId();
  const sentimentSelectId = useId();
  const tierSelectId = useId();

  function toggleRow(callId) {
    setExpandedCallIds((prev) => {
      const next = new Set(prev);
      if (next.has(callId)) {
        next.delete(callId);
      } else {
        next.add(callId);
      }
      return next;
    });
  }

  return (
    <section
      aria-labelledby="heading-call-history"
      className="rounded-xl border border-slate-800/90 bg-slate-900 p-5 shadow-lg shadow-black/20"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
        <div>
          <h2
            id="heading-call-history"
            className="text-sm font-semibold tracking-tight text-slate-100"
          >
            Call History &amp; AI Transcripts
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Click any row to inspect the Gemini summary, follow-up action items, and full transcript.
          </p>
        </div>

        <span className="rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-400">
          {calls.length} {calls.length === 1 ? 'record' : 'records'}
        </span>
      </div>

      {/* Filter Bar */}
      <div className="mb-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <label htmlFor={searchInputId} className="sr-only">
            Search caller name
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <input
              id={searchInputId}
              type="search"
              value={filters.search}
              onChange={(e) => onFilterChange('search', e.target.value)}
              placeholder="Search caller name..."
              className="w-full rounded-lg border border-slate-700/80 bg-slate-950 py-2 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="lg:col-span-2">
          <label htmlFor={skillSelectId} className="sr-only">
            Filter by skill
          </label>
          <select
            id={skillSelectId}
            value={filters.skill}
            onChange={(e) => onFilterChange('skill', e.target.value)}
            className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            {SKILL_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                Skill: {opt}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3">
          <label htmlFor={sentimentSelectId} className="sr-only">
            Filter by sentiment
          </label>
          <select
            id={sentimentSelectId}
            value={filters.sentiment}
            onChange={(e) => onFilterChange('sentiment', e.target.value)}
            className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            {SENTIMENT_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                Sentiment: {opt.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-2">
          <label htmlFor={tierSelectId} className="sr-only">
            Filter by caller tier
          </label>
          <select
            id={tierSelectId}
            value={filters.tier}
            onChange={(e) => onFilterChange('tier', e.target.value)}
            className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            {TIER_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                Tier: {opt}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex h-full min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-sky-400' : ''}`}
              aria-hidden="true"
            />
            <span className="lg:sr-only">Refresh</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Filterable call history table"
        className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/60"
      >
        <table className="min-w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <tr>
              <th scope="col" className="px-3.5 py-3">
                Caller
              </th>
              <th scope="col" className="px-3.5 py-3">
                Skill &amp; Language
              </th>
              <th scope="col" className="px-3.5 py-3">
                Assigned Agent
              </th>
              <th scope="col" className="px-3.5 py-3">
                Status
              </th>
              <th scope="col" className="px-3.5 py-3">
                Wait Time
              </th>
              <th scope="col" className="px-3.5 py-3">
                Duration
              </th>
              <th scope="col" className="px-3.5 py-3">
                Sentiment
              </th>
              <th scope="col" className="px-3.5 py-3 text-right">
                Details
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-800/80">
            {isLoading ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                  Loading call history...
                </td>
              </tr>
            ) : calls.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                  No calls match the selected filters.
                </td>
              </tr>
            ) : (
              calls.map((call) => {
                const isExpanded = expandedCallIds.has(call.id);
                const isVip = call.caller_tier === 'VIP';
                const sentimentBadge = getSentimentBadge(call.sentiment);
                const summaryText = normalizeSummaryText(call.ai_summary);
                const actionItems = normalizeActionItems(call.action_items);
                const hasAiDetails =
                  summaryText.length > 0 ||
                  Boolean(call.transcript) ||
                  actionItems.length > 0;

                return (
                  <Fragment key={call.id}>
                    <tr
                      onClick={() => toggleRow(call.id)}
                      className={`cursor-pointer transition-colors hover:bg-slate-900/85 ${
                        isExpanded ? 'bg-slate-900/75' : ''
                      }`}
                    >
                      <th scope="row" className="whitespace-nowrap px-3.5 py-3 font-normal">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100">
                            {call.caller_name || `Caller #${call.id}`}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            #{call.id}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                              isVip
                                ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                                : 'border-slate-700 bg-slate-800 text-slate-300'
                            }`}
                          >
                            {isVip && <Crown className="h-2.5 w-2.5" aria-hidden="true" />}
                            <span>{call.caller_tier || 'REGULAR'}</span>
                          </span>
                        </div>
                      </th>

                      <td className="whitespace-nowrap px-3.5 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-300">
                            {call.required_skill}
                          </span>
                          <span className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                            {call.language}
                          </span>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3 text-slate-300">
                        {call.agent_name || (
                          <span className="text-slate-500">Unassigned</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3">
                        <span
                          className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getStatusBadgeClass(
                            call.status
                          )}`}
                        >
                          {call.status}
                        </span>
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3 font-mono tabular-nums text-slate-300">
                        {formatWaitTime(call.wait_time_sec)}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3 font-mono tabular-nums text-slate-300">
                        {formatDurationMMSS(call.duration_sec)}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3">
                        {sentimentBadge ? (
                          <span
                            className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${sentimentBadge.className}`}
                          >
                            {sentimentBadge.label}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} AI details for ${
                            call.caller_name || `Call #${call.id}`
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRow(call.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-300"
                        >
                          <span>{isExpanded ? 'Hide' : 'Inspect'}</span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform duration-150 ${
                              isExpanded ? 'rotate-180 text-sky-400' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-950/90">
                        <td colSpan={8} className="px-4 py-4">
                          {!hasAiDetails ? (
                            <div className="rounded-lg border border-dashed border-slate-800 bg-slate-900/40 px-4 py-3 text-xs text-slate-400">
                              AI analysis not available for this call
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                              <div className="space-y-3 lg:col-span-5">
                                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Gemini AI Summary</span>
                                  </div>
                                  <p className="text-xs leading-relaxed text-slate-200">
                                    {summaryText || 'Summary unavailable.'}
                                  </p>
                                </div>

                                <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                                    <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Action Items</span>
                                  </div>
                                  {actionItems.length > 0 ? (
                                    <ul className="list-disc space-y-1 pl-4 text-xs text-slate-300">
                                      {actionItems.map((item, idx) => (
                                        <li key={`${call.id}-hist-action-${idx}`}>{item}</li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="text-xs text-slate-500">
                                      No action items recorded.
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 lg:col-span-7">
                                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                                  <FileText className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                                  <span>Call Transcript</span>
                                </div>
                                <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                                  {call.transcript || 'Transcript unavailable.'}
                                </pre>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
