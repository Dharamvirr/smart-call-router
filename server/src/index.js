import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { pool, checkDbConnection } from './config/db.js';
import { redis, checkRedisConnection } from './config/redis.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

app.get('/api/health', async (_req, res) => {
  const [dbResult, redisResult] = await Promise.allSettled([
    checkDbConnection(),
    checkRedisConnection(),
  ]);

  const dbUp = dbResult.status === 'fulfilled';
  const redisUp = redisResult.status === 'fulfilled';
  const allUp = dbUp && redisUp;

  const payload = {
    status: allUp ? 'ok' : 'error',
    service: 'SmartCallRouter',
    database: dbUp ? 'connected' : 'disconnected',
    redis: redisUp ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString(),
  };

  if (!allUp) {
    payload.errors = {};
    if (!dbUp) {
      payload.errors.database =
        dbResult.reason?.message || 'Database connection failed';
    }
    if (!redisUp) {
      payload.errors.redis =
        redisResult.reason?.message || 'Redis connection failed';
    }
  }

  res.status(allUp ? 200 : 503).json(payload);
});

const server = app.listen(PORT, () => {
  console.log(`SmartCallRouter server running on port ${PORT}`);
});

async function shutdown(signal) {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    try {
      await Promise.allSettled([pool.end(), redis.quit()]);
      console.log('PostgreSQL pool and Redis connection closed.');
      process.exit(0);
    } catch (err) {
      console.error('Error during shutdown:', err);
      process.exit(1);
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
