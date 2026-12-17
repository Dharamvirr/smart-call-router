import { pool } from '../config/db.js';
import { AppError } from './agentService.js';
import { enqueueCall, getCallPosition } from './queueService.js';
import { tryRouteQueue } from './routingService.js';

const VALID_CALLER_TIERS = ['REGULAR', 'VIP'];

const CALL_SELECT_COLUMNS = `
  id, caller_name, caller_phone, caller_tier, required_skill, language,
  status, assigned_agent_id, queued_at, ringing_at, connected_at, ended_at,
  transcript, ai_summary, created_at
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
