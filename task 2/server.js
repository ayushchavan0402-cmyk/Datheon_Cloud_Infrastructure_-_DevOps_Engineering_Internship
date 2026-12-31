const path = require('path');
const express = require('express');
const { Pool } = require('pg');
const { createClient } = require('redis');

function createApp({ pool, redisClient }) {
  const app = express();

  app.use(express.json());
  app.use(express.static(path.join(__dirname, 'public')));

  async function ensureNotesTable() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notes (
        id SERIAL PRIMARY KEY,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
  }

  // Health check: returns 200 only when both PostgreSQL and Redis respond
  app.get('/health', async (_req, res) => {
    const status = { status: 'ok', postgres: 'down', redis: 'down' };

    try {
      await pool.query('SELECT 1');
      status.postgres = 'up';
    } catch (err) {
      console.error('Postgres health check failed:', err.message || err.code || String(err));
    }

    try {
      if (redisClient.isReady) {
        await redisClient.ping();
        status.redis = 'up';
      }
    } catch (err) {
      console.error('Redis health check failed:', err.message || err.code || String(err));
    }

    const healthy = status.postgres === 'up' && status.redis === 'up';
    if (!healthy) {
      status.status = 'error';
    }

    return res.status(healthy ? 200 : 503).json(status);
  });

  // Visit counter stored in Redis + notes stored in PostgreSQL
  app.get('/api/data', async (_req, res) => {
    try {
      await ensureNotesTable();
      const visits = await redisClient.incr('page_visits');
      const result = await pool.query(
        'SELECT id, text, created_at FROM notes ORDER BY id DESC LIMIT 20'
      );
      return res.json({ visits, notes: result.rows });
    } catch (err) {
      console.error('GET /api/data failed:', err.message);
      return res.status(500).json({ error: 'Database or cache unavailable' });
    }
  });

  app.post('/api/notes', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      return res.status(400).json({ error: 'Note text is required' });
    }

    try {
      await ensureNotesTable();
      const result = await pool.query(
        'INSERT INTO notes (text) VALUES ($1) RETURNING id, text, created_at',
        [text]
      );
      return res.status(201).json(result.rows[0]);
    } catch (err) {
      console.error('POST /api/notes failed:', err.message);
      return res.status(500).json({ error: 'Could not save note' });
    }
  });

  return app;
}

function startServer() {
  const port = Number(process.env.PORT) || 3000;

  // PostgreSQL connection pool
  const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: Number(process.env.POSTGRES_PORT) || 5432,
    database: process.env.POSTGRES_DB || 'appdb',
    user: process.env.POSTGRES_USER || 'appuser',
    password: process.env.POSTGRES_PASSWORD || '',
    connectionTimeoutMillis: 2000,
  });

  // Redis client
  const redisClient = createClient({
    socket: {
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT) || 6379,
      connectTimeout: 2000,
      reconnectStrategy: (retries) => Math.min(retries * 200, 3000),
    },
    password: process.env.REDIS_PASSWORD || undefined,
  });

  redisClient.on('error', (err) => {
    console.error('Redis client error:', err.message || err.code || String(err));
  });

  const app = createApp({ pool, redisClient });

  const server = app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });

  // Connect to Redis in the background so /health stays reachable and returns 503 if Redis is down
  redisClient.connect().catch((err) => {
    console.error('Initial Redis connection failed:', err.message || err.code || String(err));
  });

  async function shutdown(signal) {
    console.log(`Received ${signal}, shutting down...`);
    server.close(async () => {
      await pool.end().catch(() => {});
      if (redisClient.isOpen) {
        await redisClient.quit().catch(() => {});
      }
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return { app, server, pool, redisClient };
}

if (require.main === module) {
  startServer();
}

module.exports = { createApp, startServer };
