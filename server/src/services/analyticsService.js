import { pool } from '../config/db.js';

const VALID_SENTIMENTS = new Set(['CALM', 'FRUSTRATED', 'ESCALATION_NEEDED']);
const VALID_TIERS = new Set(['REGULAR', 'VIP']);
const VALID_STATUSES = new Set([
  'QUEUED',
  'RINGING',
  'CONNECTED',
  'COMPLETED',
  'MISSED',
  'REJECTED',
]);

export async function getAnalyticsSummary() {
  const [summaryRes, sentimentRes, skillRes, agentPerfRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total_calls,
        COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_calls,
        COUNT(*) FILTER (WHERE status = 'MISSED')::int AS missed_calls,
        COALESCE(
          ROUND(
            (COUNT(*) FILTER (WHERE status = 'MISSED')::numeric * 100.0) /
            NULLIF(COUNT(*), 0),
            1
          ),
          0
        )::float AS missed_rate_percent,
        COALESCE(
          ROUND(
            AVG(EXTRACT(EPOCH FROM (connected_at - queued_at)))
              FILTER (WHERE connected_at IS NOT NULL AND queued_at IS NOT NULL)::numeric,
            1
          ),
          0
        )::float AS avg_wait_time_sec,
        COALESCE(
          ROUND(
            AVG(EXTRACT(EPOCH FROM (ended_at - connected_at)))
              FILTER (
                WHERE status = 'COMPLETED'
                  AND ended_at IS NOT NULL
                  AND connected_at IS NOT NULL
              )::numeric,
            1
          ),
          0
        )::float AS avg_handle_time_sec
      FROM calls
    `),
    pool.query(`
      SELECT
        COALESCE(COUNT(*) FILTER (WHERE sentiment = 'CALM'), 0)::int AS "CALM",
        COALESCE(COUNT(*) FILTER (WHERE sentiment = 'FRUSTRATED'), 0)::int AS "FRUSTRATED",
        COALESCE(COUNT(*) FILTER (WHERE sentiment = 'ESCALATION_NEEDED'), 0)::int AS "ESCALATION_NEEDED"
      FROM calls
    `),
    pool.query(`
      SELECT
        required_skill AS skill,
        COUNT(*)::int AS count
      FROM calls
      GROUP BY required_skill
      ORDER BY count DESC, required_skill ASC
    `),
    pool.query(`
      SELECT
        a.id AS agent_id,
        a.name AS agent_name,
        COALESCE(COUNT(c.id) FILTER (WHERE c.status = 'COMPLETED'), 0)::int AS calls_handled,
        COALESCE(
          ROUND(
            AVG(EXTRACT(EPOCH FROM (c.ended_at - c.connected_at)))
              FILTER (
                WHERE c.status = 'COMPLETED'
                  AND c.ended_at IS NOT NULL
                  AND c.connected_at IS NOT NULL
              )::numeric,
            1
          ),
          0
        )::float AS avg_handle_time_sec
      FROM agents a
      LEFT JOIN calls c ON c.assigned_agent_id = a.id
      GROUP BY a.id, a.name
      ORDER BY calls_handled DESC, a.id ASC
    `),
  ]);

  const metrics = summaryRes.rows[0] || {};
  const sentiments = sentimentRes.rows[0] || {};

  return {
    total_calls: Number(metrics.total_calls) || 0,
    completed_calls: Number(metrics.completed_calls) || 0,
    missed_calls: Number(metrics.missed_calls) || 0,
    missed_rate_percent: Number(metrics.missed_rate_percent) || 0,
    avg_wait_time_sec: Number(metrics.avg_wait_time_sec) || 0,
    avg_handle_time_sec: Number(metrics.avg_handle_time_sec) || 0,
    sentiment_breakdown: {
      CALM: Number(sentiments.CALM) || 0,
      FRUSTRATED: Number(sentiments.FRUSTRATED) || 0,
      ESCALATION_NEEDED: Number(sentiments.ESCALATION_NEEDED) || 0,
    },
    skill_breakdown: skillRes.rows.map((row) => ({
      skill: row.skill,
      count: Number(row.count) || 0,
    })),
    agent_performance: agentPerfRes.rows.map((row) => ({
      agent_id: row.agent_id,
      agent_name: row.agent_name,
      calls_handled: Number(row.calls_handled) || 0,
      avg_handle_time_sec: Number(row.avg_handle_time_sec) || 0,
    })),
  };
}

export async function getCallHistory({
  skill,
  sentiment,
  tier,
  status,
  search,
  limit,
} = {}) {
  const conditions = [];
  const params = [];

  if (typeof skill === 'string') {
    const normalizedSkill = skill.trim().toUpperCase();
    if (normalizedSkill && normalizedSkill !== 'ALL') {
      params.push(normalizedSkill);
      conditions.push(`c.required_skill = $${params.length}`);
    }
  }

  if (typeof sentiment === 'string') {
    const normalizedSentiment = sentiment.trim().toUpperCase();
    if (normalizedSentiment && normalizedSentiment !== 'ALL') {
      if (VALID_SENTIMENTS.has(normalizedSentiment)) {
        params.push(normalizedSentiment);
        conditions.push(`c.sentiment = $${params.length}`);
      } else {
        return [];
      }
    }
  }

  if (typeof tier === 'string') {
    const normalizedTier = tier.trim().toUpperCase();
    if (normalizedTier && normalizedTier !== 'ALL') {
      if (VALID_TIERS.has(normalizedTier)) {
        params.push(normalizedTier);
        conditions.push(`c.caller_tier = $${params.length}`);
      } else {
        return [];
      }
    }
  }

  if (typeof status === 'string') {
    const normalizedStatus = status.trim().toUpperCase();
    if (normalizedStatus && normalizedStatus !== 'ALL') {
      if (VALID_STATUSES.has(normalizedStatus)) {
        params.push(normalizedStatus);
        conditions.push(`c.status = $${params.length}`);
      } else {
        return [];
      }
    }
  }

  if (typeof search === 'string' && search.trim().length > 0) {
    params.push(`%${search.trim()}%`);
    conditions.push(`c.caller_name ILIKE $${params.length}`);
  }

  const parsedLimit = Number(limit);
  const resolvedLimit =
    Number.isInteger(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, 200)
      : 50;

  params.push(resolvedLimit);
  const limitParam = `$${params.length}`;
  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const query = `
    SELECT
      c.id,
      c.caller_name,
      c.caller_phone,
      c.caller_tier,
      c.required_skill,
      c.language,
      c.status,
      c.assigned_agent_id,
      a.name AS agent_name,
      c.queued_at,
      c.ringing_at,
      c.connected_at,
      c.ended_at,
      c.transcript,
      c.ai_summary,
      c.sentiment,
      c.action_items,
      c.created_at,
      CASE
        WHEN c.connected_at IS NOT NULL AND c.queued_at IS NOT NULL
          THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM (c.connected_at - c.queued_at))::numeric, 1))::float
        ELSE NULL
      END AS wait_time_sec,
      CASE
        WHEN c.ended_at IS NOT NULL AND c.connected_at IS NOT NULL
          THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM (c.ended_at - c.connected_at))::numeric, 1))::float
        ELSE NULL
      END AS duration_sec
    FROM calls c
    LEFT JOIN agents a ON c.assigned_agent_id = a.id
    ${whereClause}
    ORDER BY c.queued_at DESC NULLS LAST, c.id DESC
    LIMIT ${limitParam}
  `;

  const { rows } = await pool.query(query, params);
  return rows;
}
