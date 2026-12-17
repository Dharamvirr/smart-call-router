import { randomUUID } from 'node:crypto';
import { redis } from '../config/redis.js';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export async function acquireLock(key, ttlMs = 5000) {
  const token = randomUUID();
  const result = await redis.set(key, token, 'PX', ttlMs, 'NX');

  if (result === 'OK') {
    return { acquired: true, token };
  }

  return { acquired: false, token: null };
}

export async function releaseLock(key, token) {
  if (!token) {
    return 0;
  }

  return redis.eval(RELEASE_LOCK_LUA, 1, key, token);
}
