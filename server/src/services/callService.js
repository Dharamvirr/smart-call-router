import { pool } from '../config/db.js';
import { redis } from '../config/redis.js';
import { AppError } from './agentService.js';
import { analyzeCompletedCall } from './aiSummaryService.js';
import { enqueueCall, getCallPosition } from './queueService.js';
import { clearRingTimeout } from './ringTimeoutManager.js';
import { tryRouteForAgent, tryRouteQueue } from './routingService.js';
import {
  emitAgentStatusUpdated,
  emitCallAiAnalysisReady,
  emitCallStatusUpdated,
  emitDashboardMetrics,
} from '../socket/socketHandler.js';

const VALID_CALLER_TIERS = ['REGULAR', 'VIP'];
const WRAP_UP_COOLDOWN_MS = 5000;

const CALL_SELECT_COLUMNS = `
  id, caller_name, caller_phone, caller_tier, required_skill, language,
  status, assigned_agent_id, queued_at, ringing_at, connected_at, ended_at,
  transcript, ai_summary, sentiment, action_items, created_at
`;

const AGENT_SELECT_COLUMNS = `
  id, name, email, skills, languages, tier, status,
  active_calls_count, total_calls_handled, last_call_ended_at,
  created_at, updated_at
`;

function parsePositiveId(id) {
  const parsed = Number(id);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError('Invalid call ID. Must be a positive integer.', 400);
  }
  return parsed;
}

function requireNonEmptyString(value, fieldName) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AppError(
      `${fieldName} is required and must be a non-empty string.`,
      400
    );
  }
  return value.trim();
}

export async function createIncomingCall({
  caller_name,
  caller_phone,
  caller_tier,
  required_skill,
  language,
}) {
  const normalizedName = requireNonEmptyString(caller_name, 'caller_name');
  const normalizedSkill = requireNonEmptyString(
    required_skill,
    'required_skill'
  ).toUpperCase();
  const normalizedLanguage = requireNonEmptyString(
    language,
    'language'
  ).toUpperCase();

  const resolvedTier =
    caller_tier === undefined || caller_tier === null
      ? 'REGULAR'
      : caller_tier;

  if (!VALID_CALLER_TIERS.includes(resolvedTier)) {
    throw new AppError("caller_tier must be either 'REGULAR' or 'VIP'.", 400);
  }

  let normalizedPhone = null;
  if (caller_phone !== undefined && caller_phone !== null) {
    if (typeof caller_phone !== 'string') {
      throw new AppError('caller_phone must be a string.', 400);
    }
    normalizedPhone = caller_phone.trim() || null;
  }

  const insertQuery = `
    INSERT INTO calls (
      caller_name, caller_phone, caller_tier, required_skill, language, status
    )
    VALUES ($1, $2, $3, $4, $5, 'QUEUED')
    RETURNING ${CALL_SELECT_COLUMNS}
  `;

  const { rows } = await pool.query(insertQuery, [
    normalizedName,
    normalizedPhone,
    resolvedTier,
    normalizedSkill,
    normalizedLanguage,
  ]);

  const call = rows[0];
  const queue = await enqueueCall({
    callId: call.id,
    requiredSkill: call.required_skill,
    language: call.language,
    callerTier: call.caller_tier,
    queuedAt: call.queued_at,
  });

  const routingResult = await tryRouteQueue(
    call.required_skill,
    call.language
  );

  if (routingResult.matched && routingResult.call.id === call.id) {
    return {
      call: routingResult.call,
      assigned: true,
      assigned_agent: routingResult.agent,
    };
  }

  const currentPosition = routingResult.matched
    ? await getCallPosition(call.id, call.required_skill, call.language)
    : queue.position;

  emitCallStatusUpdated(call.id, {
    callId: call.id,
    status: call.status,
    requiredSkill: call.required_skill,
    language: call.language,
    callerTier: call.caller_tier,
    queuePosition: currentPosition,
    assignedAgentId: null,
    agentName: null,
    updatedAt: call.queued_at || new Date().toISOString(),
  });
  void emitDashboardMetrics();

  return {
    call,
    assigned: false,
    queue: {
      ...queue,
      position: currentPosition,
    },
  };
}

export async function getAllCalls({ status, required_skill, language } = {}) {
  const conditions = [];
  const params = [];

  if (typeof status === 'string' && status.trim().length > 0) {
    params.push(status.trim());
    conditions.push(`status = $${params.length}`);
  }

  if (typeof required_skill === 'string' && required_skill.trim().length > 0) {
    params.push(required_skill.trim().toUpperCase());
    conditions.push(`required_skill = $${params.length}`);
  }

  if (typeof language === 'string' && language.trim().length > 0) {
    params.push(language.trim().toUpperCase());
    conditions.push(`language = $${params.length}`);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const query = `
    SELECT ${CALL_SELECT_COLUMNS}
    FROM calls
    ${whereClause}
    ORDER BY created_at DESC
  `;

  const { rows } = await pool.query(query, params);
  return rows;
}

export async function getCallById(id) {
  const callId = parsePositiveId(id);

  const query = `
    SELECT ${CALL_SELECT_COLUMNS}
    FROM calls
    WHERE id = $1
  `;

  const { rows } = await pool.query(query, [callId]);
  const call = rows[0];

  if (!call) {
    throw new AppError('Call not found.', 404);
  }

  if (call.status === 'QUEUED') {
    const queuePosition = await getCallPosition(
      call.id,
      call.required_skill,
      call.language
    );
    return { ...call, queue_position: queuePosition };
  }

  return call;
}

export async function acceptCall(id) {
  const callId = parsePositiveId(id);
  clearRingTimeout(callId);
  const client = await pool.connect();

  let updatedCall;
  let updatedAgent;

  try {
    await client.query('BEGIN');

    const { rows: callRows } = await client.query(
      `
      SELECT ${CALL_SELECT_COLUMNS}
      FROM calls
      WHERE id = $1
      FOR UPDATE
      `,
      [callId]
    );

    const existingCall = callRows[0];
    if (!existingCall) {
      throw new AppError('Call not found.', 404);
    }

    if (
      existingCall.status !== 'RINGING' ||
      !existingCall.assigned_agent_id
    ) {
      throw new AppError(
        `Cannot accept call in '${existingCall.status}' state. Call must be RINGING with an assigned agent.`,
        400
      );
    }

    const { rows: updatedCallRows } = await client.query(
      `
      UPDATE calls
      SET status = 'CONNECTED',
          connected_at = NOW()
      WHERE id = $1 AND status = 'RINGING'
      RETURNING ${CALL_SELECT_COLUMNS}
      `,
      [callId]
    );
    updatedCall = updatedCallRows[0];

    const { rows: updatedAgentRows } = await client.query(
      `
      UPDATE agents
      SET status = 'ON_CALL',
          updated_at = NOW()
      WHERE id = $1 AND status = 'RINGING'
      RETURNING ${AGENT_SELECT_COLUMNS}
      `,
      [existingCall.assigned_agent_id]
    );

    if (updatedAgentRows.length === 0) {
      throw new AppError(
        'Assigned agent is no longer in RINGING state.',
        400
      );
    }
    updatedAgent = updatedAgentRows[0];

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await redis.del(`lock:agent:${updatedAgent.id}`);

  emitCallStatusUpdated(updatedCall.id, {
    callId: updatedCall.id,
    status: updatedCall.status,
    requiredSkill: updatedCall.required_skill,
    language: updatedCall.language,
    callerTier: updatedCall.caller_tier,
    assignedAgentId: updatedAgent.id,
    agentName: updatedAgent.name,
    updatedAt: updatedCall.connected_at || new Date().toISOString(),
  });
  emitAgentStatusUpdated(updatedAgent);
  void emitDashboardMetrics();

  return {
    call: updatedCall,
    agent: updatedAgent,
  };
}

export async function rejectCall(id) {
  const callId = parsePositiveId(id);
  clearRingTimeout(callId);
  const client = await pool.connect();

  let updatedCall;
  let updatedAgent;
  let rejectingAgentId;

  try {
    await client.query('BEGIN');

    const { rows: callRows } = await client.query(
      `
      SELECT ${CALL_SELECT_COLUMNS}
      FROM calls
      WHERE id = $1
      FOR UPDATE
      `,
      [callId]
    );

    const existingCall = callRows[0];
    if (!existingCall) {
      throw new AppError('Call not found.', 404);
    }

    if (
      existingCall.status !== 'RINGING' ||
      !existingCall.assigned_agent_id
    ) {
      throw new AppError(
        `Cannot reject call in '${existingCall.status}' state. Call must be RINGING.`,
        400
      );
    }

    rejectingAgentId = existingCall.assigned_agent_id;

    const { rows: updatedAgentRows } = await client.query(
      `
      UPDATE agents
      SET status = 'AVAILABLE',
          active_calls_count = GREATEST(active_calls_count - 1, 0),
          updated_at = NOW()
      WHERE id = $1
      RETURNING ${AGENT_SELECT_COLUMNS}
      `,
      [rejectingAgentId]
    );
    updatedAgent = updatedAgentRows[0];

    const { rows: updatedCallRows } = await client.query(
      `
      UPDATE calls
      SET status = 'QUEUED',
          assigned_agent_id = NULL,
          ringing_at = NULL
      WHERE id = $1 AND status = 'RINGING'
      RETURNING ${CALL_SELECT_COLUMNS}
      `,
      [callId]
    );
    updatedCall = updatedCallRows[0];

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await redis.del(`lock:agent:${rejectingAgentId}`);

  emitAgentStatusUpdated(updatedAgent);

  const queue = await enqueueCall({
    callId: updatedCall.id,
    requiredSkill: updatedCall.required_skill,
    language: updatedCall.language,
    callerTier: updatedCall.caller_tier,
    queuedAt: updatedCall.queued_at,
  });

  const routingResult = await tryRouteQueue(
    updatedCall.required_skill,
    updatedCall.language,
    { excludeAgentId: rejectingAgentId }
  );

  if (routingResult.matched && routingResult.call.id === updatedCall.id) {
    return {
      call: routingResult.call,
      rejected_by_agent: updatedAgent,
      reassigned: true,
      assigned_agent: routingResult.agent,
    };
  }

  const currentPosition = await getCallPosition(
    updatedCall.id,
    updatedCall.required_skill,
    updatedCall.language
  );

  emitCallStatusUpdated(updatedCall.id, {
    callId: updatedCall.id,
    status: updatedCall.status,
    requiredSkill: updatedCall.required_skill,
    language: updatedCall.language,
    callerTier: updatedCall.caller_tier,
    queuePosition: currentPosition,
    assignedAgentId: null,
    agentName: null,
    updatedAt: new Date().toISOString(),
  });
  void emitDashboardMetrics();

  return {
    call: updatedCall,
    rejected_by_agent: updatedAgent,
    reassigned: false,
    queue: {
      ...queue,
      position: currentPosition,
    },
  };
}

export async function endCall(id, { transcript = null } = {}) {
  const callId = parsePositiveId(id);

  if (
    transcript !== undefined &&
    transcript !== null &&
    typeof transcript !== 'string'
  ) {
    throw new AppError('transcript must be a string when provided.', 400);
  }
  const customTranscript =
    typeof transcript === 'string' && transcript.trim().length > 0
      ? transcript.trim()
      : null;

  const client = await pool.connect();

  let updatedCall;
  let updatedAgent = null;
  let assignedAgentId = null;

  try {
    await client.query('BEGIN');

    const { rows: callRows } = await client.query(
      `
      SELECT ${CALL_SELECT_COLUMNS}
      FROM calls
      WHERE id = $1
      FOR UPDATE
      `,
      [callId]
    );

    const existingCall = callRows[0];
    if (!existingCall) {
      throw new AppError('Call not found.', 404);
    }

    if (existingCall.status !== 'CONNECTED') {
      throw new AppError(
        `Cannot end call in '${existingCall.status}' state. Call must be CONNECTED.`,
        400
      );
    }

    assignedAgentId = existingCall.assigned_agent_id;

    const { rows: updatedCallRows } = await client.query(
      `
      UPDATE calls
      SET status = 'COMPLETED',
          ended_at = NOW()
      WHERE id = $1 AND status = 'CONNECTED'
      RETURNING ${CALL_SELECT_COLUMNS}
      `,
      [callId]
    );
    updatedCall = updatedCallRows[0];

    if (assignedAgentId) {
      const { rows: updatedAgentRows } = await client.query(
        `
        UPDATE agents
        SET status = 'WRAP_UP',
            active_calls_count = GREATEST(active_calls_count - 1, 0),
            total_calls_handled = total_calls_handled + 1,
            last_call_ended_at = NOW(),
            updated_at = NOW()
        WHERE id = $1
        RETURNING ${AGENT_SELECT_COLUMNS}
        `,
        [assignedAgentId]
      );
      updatedAgent = updatedAgentRows[0] || null;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  emitCallStatusUpdated(updatedCall.id, {
    callId: updatedCall.id,
    status: updatedCall.status,
    requiredSkill: updatedCall.required_skill,
    language: updatedCall.language,
    callerTier: updatedCall.caller_tier,
    assignedAgentId,
    agentName: updatedAgent?.name || null,
    updatedAt: updatedCall.ended_at || new Date().toISOString(),
  });
  if (updatedAgent) {
    emitAgentStatusUpdated(updatedAgent);
  }
  void emitDashboardMetrics();

  if (assignedAgentId) {
    const timer = setTimeout(async () => {
      try {
        const { rows: wrapUpRows } = await pool.query(
          `
          UPDATE agents
          SET status = 'AVAILABLE',
              updated_at = NOW()
          WHERE id = $1 AND status = 'WRAP_UP'
          RETURNING ${AGENT_SELECT_COLUMNS}
          `,
          [assignedAgentId]
        );

        if (wrapUpRows.length > 0) {
          emitAgentStatusUpdated(wrapUpRows[0]);
          void emitDashboardMetrics();
          await tryRouteForAgent(wrapUpRows[0]);
        }
      } catch (err) {
        console.error(
          `Failed to complete wrap-up cooldown for agent ${assignedAgentId}:`,
          err
        );
      }
    }, WRAP_UP_COOLDOWN_MS);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  // Trigger Gemini post-call analysis asynchronously so call end returns immediately.
  setImmediate(async () => {
    try {
      const insight = await analyzeCompletedCall(
        updatedCall,
        updatedAgent,
        customTranscript
      );
      emitCallAiAnalysisReady({
        call_id: insight.call_id,
        caller_name: insight.caller_name,
        caller_tier: insight.caller_tier,
        required_skill: insight.required_skill,
        agent_name: insight.agent_name,
        transcript: insight.transcript,
        ai_summary: insight.ai_summary,
        sentiment: insight.sentiment,
        action_items: insight.action_items,
        analyzed_at: insight.analyzed_at,
      });
    } catch (err) {
      console.error(
        `[AI_SUMMARY] Unhandled background analysis error for Call #${updatedCall.id}:`,
        err
      );
    }
  });

  return {
    call: updatedCall,
    agent: updatedAgent,
    wrap_up_seconds: WRAP_UP_COOLDOWN_MS / 1000,
  };
}
