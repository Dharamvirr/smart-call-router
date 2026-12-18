import { pool } from '../config/db.js';
import { tryRouteForAgent } from './routingService.js';
import {
  emitAgentStatusUpdated,
  emitDashboardMetrics,
} from '../socket/socketHandler.js';

const VALID_TIERS = ['L1', 'L2'];
const ALLOWED_MANUAL_STATUSES = ['AVAILABLE', 'OFFLINE'];
const BUSY_STATUSES = ['RINGING', 'ON_CALL', 'WRAP_UP'];

export class AppError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

function parsePositiveId(id) {
  const parsed = Number(id);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError('Invalid agent ID. Must be a positive integer.', 400);
  }
  return parsed;
}

function normalizeUppercaseArray(arr, fieldName) {
  if (!Array.isArray(arr) || arr.length === 0) {
    throw new AppError(`${fieldName} must be a non-empty array.`, 400);
  }

  const normalized = arr.map((item) => {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new AppError(
        `All items in ${fieldName} must be non-empty strings.`,
        400
      );
    }
    return item.trim().toUpperCase();
  });

  return [...new Set(normalized)];
}

export async function getAllAgents({ status, skill, language } = {}) {
  const conditions = [];
  const params = [];

  if (typeof status === 'string' && status.trim().length > 0) {
    params.push(status.trim());
    conditions.push(`status = $${params.length}`);
  }

  if (typeof skill === 'string' && skill.trim().length > 0) {
    params.push(skill.trim().toUpperCase());
    conditions.push(`$${params.length} = ANY(skills)`);
  }

  if (typeof language === 'string' && language.trim().length > 0) {
    params.push(language.trim().toUpperCase());
    conditions.push(`$${params.length} = ANY(languages)`);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const query = `
    SELECT id, name, email, skills, languages, tier, status,
           active_calls_count, total_calls_handled, last_call_ended_at,
           created_at, updated_at
    FROM agents
    ${whereClause}
    ORDER BY id ASC
  `;

  const { rows } = await pool.query(query, params);
  return rows;
}

export async function getAgentById(id) {
  const agentId = parsePositiveId(id);

  const query = `
    SELECT id, name, email, skills, languages, tier, status,
           active_calls_count, total_calls_handled, last_call_ended_at,
           created_at, updated_at
    FROM agents
    WHERE id = $1
  `;

  const { rows } = await pool.query(query, [agentId]);
  return rows[0] || null;
}

export async function createAgent({ name, email, skills, languages, tier }) {
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new AppError('name is required and must be a non-empty string.', 400);
  }

  if (typeof email !== 'string' || email.trim().length === 0) {
    throw new AppError('email is required and must be a non-empty string.', 400);
  }

  const normalizedSkills = normalizeUppercaseArray(skills, 'skills');
  const normalizedLanguages = normalizeUppercaseArray(languages, 'languages');

  if (!VALID_TIERS.includes(tier)) {
    throw new AppError("tier must be either 'L1' or 'L2'.", 400);
  }

  const query = `
    INSERT INTO agents (name, email, skills, languages, tier, status)
    VALUES ($1, $2, $3, $4, $5, 'OFFLINE')
    RETURNING id, name, email, skills, languages, tier, status,
              active_calls_count, total_calls_handled, last_call_ended_at,
              created_at, updated_at
  `;

  try {
    const { rows } = await pool.query(query, [
      name.trim(),
      email.trim().toLowerCase(),
      normalizedSkills,
      normalizedLanguages,
      tier,
    ]);
    return rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError('An agent with this email already exists.', 409);
    }
    throw err;
  }
}

export async function updateAgentStatus(id, newStatus) {
  const agentId = parsePositiveId(id);

  if (!ALLOWED_MANUAL_STATUSES.includes(newStatus)) {
    throw new AppError(
      "Invalid status. Manual transitions are only allowed to 'AVAILABLE' or 'OFFLINE'.",
      400
    );
  }

  const existingAgent = await getAgentById(agentId);
  if (!existingAgent) {
    throw new AppError('Agent not found.', 404);
  }

  if (BUSY_STATUSES.includes(existingAgent.status)) {
    throw new AppError(
      'Cannot manually change status while agent is currently busy in a call workflow',
      409
    );
  }

  const query = `
    UPDATE agents
    SET status = $1,
        updated_at = NOW()
    WHERE id = $2
    RETURNING id, name, email, skills, languages, tier, status,
              active_calls_count, total_calls_handled, last_call_ended_at,
              created_at, updated_at
  `;

  const { rows } = await pool.query(query, [newStatus, agentId]);
  const updatedAgent = rows[0];

  emitAgentStatusUpdated(updatedAgent);
  void emitDashboardMetrics();

  if (newStatus === 'AVAILABLE') {
    const routingResult = await tryRouteForAgent(updatedAgent);
    if (routingResult.matched) {
      return {
        ...routingResult.agent,
        auto_assigned_call: routingResult.call,
      };
    }
    return {
      ...updatedAgent,
      auto_assigned_call: null,
    };
  }

  return updatedAgent;
}
