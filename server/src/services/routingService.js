import { pool } from '../config/db.js';
import { AppError } from './agentService.js';
import { peekHighestPriorityCall, removeFromQueue } from './queueService.js';

const VALID_CALLER_TIERS = ['REGULAR', 'VIP'];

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
    SELECT id, name, email, skills, languages, tier, status,
           active_calls_count, total_calls_handled, last_call_ended_at,
           created_at, updated_at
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
  // TODO (Step 2.4): Wrap agent claim inside Redis distributed lock (SET NX)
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
      RETURNING id, name, email, skills, languages, tier, status,
                active_calls_count, total_calls_handled, last_call_ended_at,
                created_at, updated_at
      `,
      [agentId]
    );

    if (agentResult.rowCount === 0) {
      throw new AppError('Agent is no longer available.', 409);
    }
    updatedAgent = agentResult.rows[0];

    const callResult = await client.query(
      `
      UPDATE calls
      SET status = 'RINGING',
          assigned_agent_id = $1,
          ringing_at = NOW()
      WHERE id = $2 AND status = 'QUEUED'
      RETURNING id, caller_name, caller_phone, caller_tier, required_skill,
                language, status, assigned_agent_id, queued_at, ringing_at,
                connected_at, ended_at, transcript, ai_summary, created_at
      `,
      [agentId, callId]
    );

    if (callResult.rowCount === 0) {
      throw new AppError('Call is no longer queued.', 409);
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

  return { call: updatedCall, agent: updatedAgent };
}

export async function tryRouteQueue(requiredSkill, language) {
  while (true) {
    const top = await peekHighestPriorityCall(requiredSkill, language);
    if (!top) {
      return { matched: false, reason: 'QUEUE_EMPTY' };
    }

    const { rows } = await pool.query(
      `
      SELECT id, caller_name, caller_phone, caller_tier, required_skill,
             language, status, assigned_agent_id, queued_at, ringing_at,
             connected_at, ended_at, transcript, ai_summary, created_at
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

    const { call: updatedCall, agent: updatedAgent } = await assignCallToAgent(
      call.id,
      candidates[0].id
    );

    return { matched: true, call: updatedCall, agent: updatedAgent };
  }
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

  while (true) {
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

    const { call: updatedCall, agent: updatedAgent } = await assignCallToAgent(
      call.id,
      agent.id
    );

    return { matched: true, call: updatedCall, agent: updatedAgent };
  }
}
