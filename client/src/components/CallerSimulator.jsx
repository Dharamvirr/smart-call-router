import { useId, useState } from 'react';
import { Crown, Loader2, PhoneOutgoing, User, Zap } from 'lucide-react';
import { placeIncomingCall } from '../services/api';
import socket from '../services/socket';

export const SKILL_OPTIONS = [
  { value: 'FNO', label: 'FNO — Futures & Options' },
  { value: 'KYC', label: 'KYC — Onboarding & Verification' },
  { value: 'ORDERS', label: 'ORDERS — Trade Execution' },
  { value: 'PAYMENTS', label: 'PAYMENTS — Funds & Payouts' },
];

export const LANGUAGE_OPTIONS = [
  { value: 'HINDI', label: 'HINDI' },
  { value: 'ENGLISH', label: 'ENGLISH' },
];

const INDIAN_CALLER_NAMES = [
  'Ananya Mehta',
  'Siddharth Iyer',
  'Kavya Deshmukh',
  'Arjun Malhotra',
  'Neha Chatterjee',
  'Aditya Joshi',
  'Meera Krishnan',
  'Raghav Bansal',
  'Divya Menon',
  'Karanveer Gill',
  'Pooja Kulkarni',
  'Nikhil Kapoor',
  'Ishita Sen',
  'Varun Reddy',
  'Tanvi Agarwal',
  'Devansh Tiwari',
];

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function generateCallerName() {
  return pickRandom(INDIAN_CALLER_NAMES);
}

function normalizeCallResult(result) {
  if (!result?.call) return null;
  const call = { ...result.call };

  if (result.assigned && result.assigned_agent) {
    call.assigned_agent_name = result.assigned_agent.name;
    call.queue_position = null;
  } else if (result.queue?.position !== undefined) {
    call.queue_position = result.queue.position;
  }

  return call;
}

export default function CallerSimulator({ onCallsCreated }) {
  const formHeadingId = useId();
  const callerNameId = useId();
  const callerNameHintId = useId();
  const skillId = useId();
  const languageId = useId();

  const [callerName, setCallerName] = useState('');
  const [callerTier, setCallerTier] = useState('REGULAR');
  const [requiredSkill, setRequiredSkill] = useState('FNO');
  const [language, setLanguage] = useState('HINDI');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isBursting, setIsBursting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const isBusy = isSubmitting || isBursting;

  async function handleSingleSubmit(event) {
    event.preventDefault();
    if (isBusy) return;

    const resolvedName = callerName.trim() || generateCallerName();
    setIsSubmitting(true);
    setFeedback(null);

    try {
      const result = await placeIncomingCall({
        caller_name: resolvedName,
        caller_tier: callerTier,
        required_skill: requiredSkill,
        language,
      });

      const createdCall = normalizeCallResult(result);
      if (createdCall) {
        socket.emit('join_call', { callId: createdCall.id });
        onCallsCreated?.([createdCall]);
      }

      setCallerName('');
      setFeedback({
        type: 'success',
        text: result.assigned
          ? `Call #${createdCall?.id} ringing on ${result.assigned_agent?.name || 'agent'}.`
          : `Call #${createdCall?.id} queued at #${createdCall?.queue_position ?? 1}.`,
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        text:
          error.response?.data?.error ||
          error.message ||
          'Failed to place incoming call.',
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleBurstTest() {
    if (isBusy) return;

    setIsBursting(true);
    setFeedback(null);

    const shuffledNames = [...INDIAN_CALLER_NAMES].sort(
      () => Math.random() - 0.5
    );

    // 3 VIPs and 5 REGULARs with varied skills/languages matching seeded agents
    const burstPayloads = Array.from({ length: 8 }, (_, index) => {
      const tier = index < 3 ? 'VIP' : 'REGULAR';
      const skill = SKILL_OPTIONS[index % SKILL_OPTIONS.length].value;
      const lang =
        index % 3 === 0
          ? 'ENGLISH'
          : index % 2 === 0
            ? 'HINDI'
            : pickRandom(LANGUAGE_OPTIONS).value;

      return {
        caller_name: shuffledNames[index] || generateCallerName(),
        caller_tier: tier,
        required_skill: skill,
        language: lang,
      };
    }).sort(() => Math.random() - 0.5);

    try {
      const settled = await Promise.all(
        burstPayloads.map((payload) => placeIncomingCall(payload))
      );

      const createdCalls = settled
        .map(normalizeCallResult)
        .filter(Boolean);

      for (const call of createdCalls) {
        socket.emit('join_call', { callId: call.id });
      }

      onCallsCreated?.(createdCalls);

      const assignedCount = settled.filter((r) => r.assigned).length;
      const queuedCount = createdCalls.length - assignedCount;

      setFeedback({
        type: 'success',
        text: `Burst complete: ${assignedCount} ringing, ${queuedCount} queued.`,
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        text:
          error.response?.data?.error ||
          error.message ||
          'Burst test encountered an error.',
      });
    } finally {
      setIsBursting(false);
    }
  }

  return (
    <form
      onSubmit={handleSingleSubmit}
      aria-labelledby={formHeadingId}
      className="space-y-3.5"
    >
      <h3 id={formHeadingId} className="sr-only">
        Simulated Call Intake Form
      </h3>

      <div>
        <label
          htmlFor={callerNameId}
          className="mb-1.5 block text-xs font-medium text-slate-300"
        >
          Caller Name <span className="text-slate-500">(optional)</span>
        </label>
        <input
          id={callerNameId}
          name="caller_name"
          type="text"
          value={callerName}
          onChange={(e) => setCallerName(e.target.value)}
          placeholder="Auto-generates Indian name if blank"
          aria-describedby={callerNameHintId}
          autoComplete="off"
          className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <p id={callerNameHintId} className="sr-only">
          Optional caller name; leaves blank to auto-generate a realistic Indian caller name.
        </p>
      </div>

      <fieldset>
        <legend className="mb-1.5 block text-xs font-medium text-slate-300">
          Caller Tier
        </legend>
        <div className="grid grid-cols-2 gap-2">
          <label
            className={`relative flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
              callerTier === 'REGULAR'
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <input
              type="radio"
              name="caller_tier"
              value="REGULAR"
              checked={callerTier === 'REGULAR'}
              onChange={(e) => setCallerTier(e.target.value)}
              className="peer sr-only"
            />
            <User className="h-3.5 w-3.5" aria-hidden="true" />
            <span>REGULAR</span>
            <span className="pointer-events-none absolute inset-0 rounded-lg peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400" />
          </label>

          <label
            className={`relative flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
              callerTier === 'VIP'
                ? 'border-amber-400/70 bg-amber-500/15 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.15)]'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-amber-500/40 hover:text-amber-200'
            }`}
          >
            <input
              type="radio"
              name="caller_tier"
              value="VIP"
              checked={callerTier === 'VIP'}
              onChange={(e) => setCallerTier(e.target.value)}
              className="peer sr-only"
            />
            <Crown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>VIP</span>
            <span className="pointer-events-none absolute inset-0 rounded-lg peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400" />
          </label>
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={skillId}
            className="mb-1.5 block text-xs font-medium text-slate-300"
          >
            Required Skill
          </label>
          <select
            id={skillId}
            name="required_skill"
            value={requiredSkill}
            onChange={(e) => setRequiredSkill(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {SKILL_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor={languageId}
            className="mb-1.5 block text-xs font-medium text-slate-300"
          >
            Language
          </label>
          <select
            id={languageId}
            name="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            {LANGUAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 pt-0.5 sm:grid-cols-2">
        <button
          type="submit"
          disabled={isBusy}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <PhoneOutgoing className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{isSubmitting ? 'Placing Call...' : 'Place Call'}</span>
        </button>

        <button
          type="button"
          onClick={handleBurstTest}
          disabled={isBusy}
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 transition-colors hover:border-amber-400/70 hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isBursting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Zap className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{isBursting ? 'Sending 8 Calls...' : 'Burst Test (8 Calls)'}</span>
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-lg border px-3 py-2 text-xs ${
            feedback.type === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </form>
  );
}
