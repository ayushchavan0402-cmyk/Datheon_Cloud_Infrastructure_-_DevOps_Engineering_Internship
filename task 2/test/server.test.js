const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');

async function withServer(deps, fn) {
  const app = createApp(deps);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe('server routes', () => {
  it('GET /health returns 200 when Postgres and Redis are up', async () => {
    const pool = {
      query: async () => ({ rows: [{ '?column?': 1 }] }),
    };
    const redisClient = {
      isReady: true,
      ping: async () => 'PONG',
    };

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/health`);
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.deepEqual(body, { status: 'ok', postgres: 'up', redis: 'up' });
    });
  });

  it('GET /health returns 503 when Postgres is down', async () => {
    const pool = {
      query: async () => {
        throw new Error('connection refused');
      },
    };
    const redisClient = {
      isReady: true,
      ping: async () => 'PONG',
    };

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/health`);
      const body = await res.json();

      assert.equal(res.status, 503);
      assert.deepEqual(body, { status: 'error', postgres: 'down', redis: 'up' });
    });
  });

  it('GET /health returns 503 when Redis is not ready', async () => {
    const pool = {
      query: async () => ({ rows: [{ '?column?': 1 }] }),
    };
    const redisClient = {
      isReady: false,
      ping: async () => 'PONG',
    };

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/health`);
      const body = await res.json();

      assert.equal(res.status, 503);
      assert.deepEqual(body, { status: 'error', postgres: 'up', redis: 'down' });
    });
  });

  it('GET /api/data returns visit count and notes', async () => {
    const sampleNotes = [{ id: 1, text: 'Hello DevOps', created_at: '2026-01-01T00:00:00.000Z' }];
    const pool = {
      query: async (sql) => {
        if (sql.includes('CREATE TABLE')) return { rows: [] };
        return { rows: sampleNotes };
      },
    };
    const redisClient = {
      incr: async () => 7,
    };

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/data`);
      const body = await res.json();

      assert.equal(res.status, 200);
      assert.deepEqual(body, { visits: 7, notes: sampleNotes });
    });
  });

  it('GET /api/data returns 500 when backend fails', async () => {
    const pool = {
      query: async () => {
        throw new Error('db down');
      },
    };
    const redisClient = {
      incr: async () => 1,
    };

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/data`);
      const body = await res.json();

      assert.equal(res.status, 500);
      assert.deepEqual(body, { error: 'Database or cache unavailable' });
    });
  });

  it('POST /api/notes validates empty input with 400', async () => {
    const pool = { query: async () => ({ rows: [] }) };
    const redisClient = {};

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '   ' }),
      });
      const body = await res.json();

      assert.equal(res.status, 400);
      assert.deepEqual(body, { error: 'Note text is required' });
    });
  });

  it('POST /api/notes trims text and returns 201 on valid input', async () => {
    let insertedParams = null;
    const pool = {
      query: async (sql, params) => {
        if (sql.includes('CREATE TABLE')) return { rows: [] };
        insertedParams = params;
        return {
          rows: [{ id: 2, text: params[0], created_at: '2026-01-01T00:00:00.000Z' }],
        };
      },
    };
    const redisClient = {};

    await withServer({ pool, redisClient }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '  CI/CD pipeline note  ' }),
      });
      const body = await res.json();

      assert.equal(res.status, 201);
      assert.deepEqual(insertedParams, ['CI/CD pipeline note']);
      assert.equal(body.text, 'CI/CD pipeline note');
    });
  });
});
