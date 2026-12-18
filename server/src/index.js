import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { pool, checkDbConnection } from './config/db.js';
import { redis, checkRedisConnection } from './config/redis.js';
import { getCorsOrigin } from './config/cors.js';
import { ensureAgentsSeeded, ensureDatabaseSchema } from './db/migrate.js';
import { initSocket } from './socket/socketHandler.js';
import agentRoutes from './routes/agentRoutes.js';
import analyticsRoutes from './routes/analyticsRoutes.js';
import callRoutes from './routes/callRoutes.js';
import routingRoutes from './routes/routingRoutes.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(
  cors({
    origin: getCorsOrigin(),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  })
);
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

app.use('/api/agents', agentRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/calls', callRoutes);
app.use('/api/routing', routingRoutes);

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }

  const statusCode = err.statusCode || err.status || 500;
  if (statusCode >= 500) {
    console.error('Unhandled server error:', err);
  }

  const message =
    statusCode >= 500
      ? 'Internal server error.'
      : err.message || 'Request failed.';

  return res.status(statusCode).json({ error: message });
});

const httpServer = http.createServer(app);
const io = initSocket(httpServer);

async function startServer() {
  try {
    await ensureDatabaseSchema();
    await ensureAgentsSeeded();
    httpServer.listen(PORT, () => {
      console.log(`SmartCallRouter server running on port ${PORT}`);
    });
  } catch (err) {
    console.error('Failed to initialize server:', err);
    process.exit(1);
  }
}

startServer();

async function shutdown(signal) {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  io.close();
  httpServer.close(async () => {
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
