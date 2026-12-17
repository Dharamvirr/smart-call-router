import { pool } from '../config/db.js';
import { AppError } from './agentService.js';
import { peekHighestPriorityCall, removeFromQueue } from './queueService.js';
import { acquireLock, releaseLock } from '../utils/redisLock.js';

const VALID_CALLER_TIERS = ['REGULAR', 'VIP'];
const LOCK_TTL_MS = 5000;
const MAX_ROUTING_ATTEMPTS = 5;

const AGENT_COLUMNS = `
  id, name, email, skills, languages, tier, status,
  active_calls_count, total_calls_handled, last_call_ended_at,
  created_at, updated_at
`;

const CALL_COLUMNS = `
  id, caller_name, caller_phone, caller_tier, required_skill,
  language, status, assigned_agent_id, queued_at, ringing_at,
  connected_at, ended_at, transcript, ai_summary, created_at
`;

export async function findCandidateAgents({
  requiredSkill,
  language,
  callerTier = 'REGULAR',
}) {
  if (typeof requiredSkill !== 'string' || requiredSkill.trim().length === 0) {
    throw new AppError(
      'requiredSkill is required and must be a non-empty string.',
      400
    );
  }
  if (typeof language !== 'string' || language.trim().length === 0) {
    throw new AppError(
      'language is required and must be a non-empty string.',
      400
    );
  }
  if (!VALID_CALLER_TIERS.includes(callerTier)) {
    throw new AppError("callerTier must be either 'REGULAR' or 'VIP'.", 400);
  }

  const skill = requiredSkill.trim().toUpperCase();
  const lang = language.trim().toUpperCase();
  const preferredTier = callerTier === 'VIP' ? 'L2' : 'L1';

  const query = `
    SELECT ${AGENT_COLUMNS}
    FROM agents
    WHERE status = 'AVAILABLE'
      AND $1 = ANY(skills)
      AND $2 = ANY(languages)
    ORDER BY
      CASE WHEN tier = $3 THEN 0 ELSE 1 END,
      last_call_ended_at ASC NULLS FIRST,
      total_calls_handled ASC,
      id ASC
  `;

  const { rows } = await pool.query(query, [skill, lang, preferredTier]);
  return rows;
}

export async function assignCallToAgent(callId, agentId) {
  const agentLockKey = `lock:agent:${agentId}`;
  const callLockKey = `lock:call:${callId}`;

  let agentLock = { acquired: false, token: null };
  let callLock = { acquired: false, token: null };

  try {
    agentLock = await acquireLock(agentLockKey, LOCK_TTL_MS);
    if (!agentLock.acquired) {
      return { acquired: false, reason: 'LOCK_CONTENTION' };
    }

    callLock = await acquireLock(callLockKey, LOCK_TTL_MS);
    if (!callLock.acquired) {
      return { acquired: false, reason: 'LOCK_CONTENTION' };
    }

    const client = await pool.connect();
    let updatedAgent;
    let updatedCall;

    try {
      await client.query('BEGIN');

      const agentResult = await client.query(
        `
        UPDATE agents
        SET status = 'RINGING',
            active_calls_count = active_calls_count + 1,
            updated_at = NOW()
        WHERE id = $1 AND status = 'AVAILABLE'
        RETURNING ${AGENT_COLUMNS}
        `,
        [agentId]
      );

      if (agentResult.rowCount === 0) {
        await client.query('ROLLBACK');
        return { acquired: false, reason: 'STATE_CHANGED' };
      }
      updatedAgent = agentResult.rows[0];

      const callResult = await client.query(
        `
        UPDATE calls
        SET status = 'RINGING',
            assigned_agent_id = $1,
            ringing_at = NOW()
        WHERE id = $2 AND status = 'QUEUED'
        RETURNING ${CALL_COLUMNS}
        `,
        [agentId, callId]
      );

      if (callResult.rowCount === 0) {
        await client.query('ROLLBACK');
        return { acquired: false, reason: 'STATE_CHANGED' };
      }
      updatedCall = callResult.rows[0];

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    await removeFromQueue(
      updatedCall.id,
      updatedCall.required_skill,
      updatedCall.language
    );

    return { acquired: true, call: updatedCall, agent: updatedAgent };
  } finally {
    await Promise.allSettled([
      callLock.acquired ? releaseLock(callLockKey, callLock.token) : null,
      agentLock.acquired ? releaseLock(agentLockKey, agentLock.token) : null,
    ]);
  }
}

export async function tryRouteQueue(requiredSkill, language) {
  let attempts = 0;

  while (attempts < MAX_ROUTING_ATTEMPTS) {
    attempts += 1;

    const top = await peekHighestPriorityCall(requiredSkill, language);
    if (!top) {
      return { matched: false, reason: 'QUEUE_EMPTY' };
    }

    const { rows } = await pool.query(
      `
      SELECT ${CALL_COLUMNS}
      FROM calls
      WHERE id = $1
      `,
      [top.callId]
    );

    const call = rows[0];
    if (!call || call.status !== 'QUEUED') {
      await removeFromQueue(top.callId, requiredSkill, language);
      continue;
    }

    const candidates = await findCandidateAgents({
      requiredSkill: call.required_skill,
      language: call.language,
      callerTier: call.caller_tier,
    });

    if (candidates.length === 0) {
      return { matched: false, reason: 'NO_AVAILABLE_AGENT' };
    }

    for (const candidate of candidates) {
      const outcome = await assignCallToAgent(call.id, candidate.id);
      if (outcome.acquired) {
        return { matched: true, call: outcome.call, agent: outcome.agent };
      }
    }
  }

  return { matched: false, reason: 'CONTENTION_LIMIT_REACHED' };
}

export async function tryRouteForAgent(agent) {
  const skills = Array.isArray(agent?.skills) ? agent.skills : [];
  const languages = Array.isArray(agent?.languages) ? agent.languages : [];

  if (skills.length === 0 || languages.length === 0) {
    return { matched: false };
  }

  const combinations = [];
  for (const skill of skills) {
    for (const language of languages) {
      combinations.push({ skill, language });
    }
  }

  let attempts = 0;

  while (attempts < MAX_ROUTING_ATTEMPTS) {
    attempts += 1;

    const peeked = await Promise.all(
      combinations.map(async ({ skill, language }) => {
        const entry = await peekHighestPriorityCall(skill, language);
        return entry ? { ...entry, skill, language } : null;
      })
    );

    const validEntries = peeked.filter(Boolean);
    if (validEntries.length === 0) {
      return { matched: false };
    }

    validEntries.sort((a, b) => a.score - b.score);
    const best = validEntries[0];

    const { rows } = await pool.query(
      `
      SELECT id, status
      FROM calls
      WHERE id = $1
      `,
      [best.callId]
    );

    const call = rows[0];
    if (!call || call.status !== 'QUEUED') {
      await removeFromQueue(best.callId, best.skill, best.language);
      continue;
    }

    const outcome = await assignCallToAgent(call.id, agent.id);
    if (outcome.acquired) {
      return { matched: true, call: outcome.call, agent: outcome.agent };
    }

    const agentCheck = await pool.query(
      'SELECT status FROM agents WHERE id = $1',
      [agent.id]
    );
    if (agentCheck.rows[0]?.status !== 'AVAILABLE') {
      return { matched: false };
    }
  }

  return { matched: false };
}
