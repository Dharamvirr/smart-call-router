import Redis from 'ioredis';

const redisUrl = process.env.REDIS_URL || '';
const isTls = redisUrl.startsWith('rediss://');

export const redis = new Redis(redisUrl, {
  ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
  maxRetriesPerRequest: 2,
});

redis.on('connect', () => {
  console.log('Redis connected');
});

redis.on('error', (err) => {
  console.error('Redis connection error:', err.message);
});

export async function checkRedisConnection() {
  try {
    const result = await redis.ping();
    if (result !== 'PONG') {
      throw new Error(`Unexpected Redis PING response: ${result}`);
    }
    return true;
  } catch (err) {
    console.error('Redis connection check failed:', err.message);
    throw err;
  }
}
