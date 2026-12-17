import { redis } from '../config/redis.js';

const ACTIVE_QUEUES_KEY = 'active_queues';
const REGULAR_TIER_OFFSET = 1e13;

export function buildQueueKey(requiredSkill, language) {
  const skill = String(requiredSkill).trim().toUpperCase();
  const lang = String(language).trim().toUpperCase();
  return `call_queue:${skill}:${lang}`;
}

export function calculatePriorityScore(callerTier, timestampMs = Date.now()) {
  const tierOffset = callerTier === 'VIP' ? 0 : REGULAR_TIER_OFFSET;
  return tierOffset + Number(timestampMs);
}

export async function enqueueCall({
  callId,
  requiredSkill,
  language,
  callerTier,
  queuedAt,
}) {
  const queueKey = buildQueueKey(requiredSkill, language);
  const timestampMs =
    queuedAt !== undefined && queuedAt !== null
      ? new Date(queuedAt).getTime()
      : Date.now();
  const score = calculatePriorityScore(callerTier, timestampMs);
  const member = String(callId);

  await redis.zadd(queueKey, score, member);
  await redis.sadd(ACTIVE_QUEUES_KEY, queueKey);

  const rank = await redis.zrank(queueKey, member);
  const position = rank !== null ? rank + 1 : null;

  return { queueKey, score, position };
}

export async function getCallPosition(callId, requiredSkill, language) {
  const queueKey = buildQueueKey(requiredSkill, language);
  const rank = await redis.zrank(queueKey, String(callId));
  return rank !== null ? rank + 1 : null;
}

export async function removeFromQueue(callId, requiredSkill, language) {
  const queueKey = buildQueueKey(requiredSkill, language);
  return redis.zrem(queueKey, String(callId));
}

export async function peekHighestPriorityCall(requiredSkill, language) {
  const queueKey = buildQueueKey(requiredSkill, language);
  const entries = await redis.zrange(queueKey, 0, 0, 'WITHSCORES');

  if (!entries || entries.length < 2) {
    return null;
  }

  const numericId = Number(entries[0]);
  return {
    callId: Number.isNaN(numericId) ? entries[0] : numericId,
    score: Number(entries[1]),
  };
}

export async function getAllQueuesStatus() {
  const queueKeys = await redis.smembers(ACTIVE_QUEUES_KEY);
  queueKeys.sort();

  const summaries = await Promise.all(
    queueKeys.map(async (queueKey) => {
      const entries = await redis.zrange(queueKey, 0, -1, 'WITHSCORES');
      const calls = [];

      for (let i = 0; i < entries.length; i += 2) {
        const rawCallId = entries[i];
        const rawScore = entries[i + 1];
        const numericId = Number(rawCallId);

        calls.push({
          callId: Number.isNaN(numericId) ? rawCallId : numericId,
          score: Number(rawScore),
          position: calls.length + 1,
        });
      }

      return {
        queueKey,
        depth: calls.length,
        calls,
      };
    })
  );

  return summaries;
}
