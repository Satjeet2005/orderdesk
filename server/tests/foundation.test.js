import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { validate } from '../src/middleware/validate.js';
import { createErrorHandler } from '../src/middleware/errorHandler.js';

const errorHandler = createErrorHandler({ isProduction: false });
import { asyncHandler } from '../src/utils/asyncHandler.js';
import { AppError } from '../src/utils/AppError.js';

const validEnv = {
  MONGODB_URI: 'mongodb://localhost/x',
  JWT_ACCESS_SECRET: 'a'.repeat(16),
  JWT_REFRESH_SECRET: 'b'.repeat(16),
};

describe('env validation', () => {
  it('applies defaults to a minimal valid env', () => {
    const env = parseEnv(validEnv);
    expect(env.PORT).toBe(4000);
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(7);
    expect(env.APP_NAME).toBe('Jawab');
    expect(env.DEMO_MODE).toBe(false);
  });

  it('DEMO_MODE is a real boolean: "false" is false (not truthy), "true" is true, junk is rejected', () => {
    expect(parseEnv({ ...validEnv, DEMO_MODE: 'false' }).DEMO_MODE).toBe(false);
    expect(parseEnv({ ...validEnv, DEMO_MODE: 'true' }).DEMO_MODE).toBe(true);
    for (const junk of ['1', 'yes', 'TRUE', '']) {
      expect(() => parseEnv({ ...validEnv, DEMO_MODE: junk }), junk).toThrow(/DEMO_MODE/);
    }
  });

  it('APP_NAME can be overridden', () => {
    expect(parseEnv({ ...validEnv, APP_NAME: 'Reply Desk' }).APP_NAME).toBe('Reply Desk');
  });

  it('throws a clear message listing every problem', () => {
    expect(() => parseEnv({})).toThrow(/MONGODB_URI/);
    expect(() => parseEnv({})).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects short secrets and negative proxy hops', () => {
    expect(() => parseEnv({ ...validEnv, JWT_ACCESS_SECRET: 'short' })).toThrow();
    expect(() => parseEnv({ ...validEnv, TRUST_PROXY_HOPS: '-1' })).toThrow(/TRUST_PROXY_HOPS/);
  });
});

describe('app foundation', () => {
  const app = createApp();

  it('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('unknown route returns the standard 404 error shape', async () => {
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(typeof res.body.error.message).toBe('string');
  });

  it('malformed JSON returns 400 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects bodies over 100 KB', async () => {
    const res = await request(app)
      .post('/health')
      .send({ blob: 'x'.repeat(120 * 1024) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('sets security headers (helmet)', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('validate middleware and error handler', () => {
  function build() {
    const app = express();
    app.use(express.json());
    app.get(
      '/items',
      validate({ query: z.strictObject({ category: z.string().optional() }) }),
      (req, res) => res.json(req.query),
    );
    app.post(
      '/items',
      validate({ body: z.strictObject({ name: z.string().min(2) }) }),
      (req, res) => res.json(req.body),
    );
    app.get(
      '/boom',
      asyncHandler(async () => {
        throw new Error('secret internals');
      }),
    );
    app.get(
      '/app-error',
      asyncHandler(async () => {
        throw new AppError('FORBIDDEN', 'No');
      }),
    );
    app.use(errorHandler);
    return app;
  }

  it('returns details with path and message on invalid body', async () => {
    const res = await request(build()).post('/items').send({ name: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toBe('body.name');
  });

  it('rejects unknown body keys (strict schema)', async () => {
    const res = await request(build()).post('/items').send({ name: 'ok', role: 'owner' });
    expect(res.status).toBe(400);
  });

  it('rejects NoSQL operator injection in query: ?category[$ne]=x', async () => {
    const res = await request(build()).get('/items?category[$ne]=x');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects "$" and "." keys in a JSON body', async () => {
    const a = await request(build()).post('/items').send({ name: 'ok', $where: '1' });
    const b = await request(build()).post('/items').send({ 'a.b': 1, name: 'ok' });
    expect(a.status).toBe(400);
    expect(b.status).toBe(400);
  });

  it('maps AppError to its status and never includes a stack in the response', async () => {
    const forbidden = await request(build()).get('/app-error');
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: { code: 'FORBIDDEN', message: 'No' } });

    const boom = await request(build()).get('/boom');
    expect(boom.status).toBe(500);
    expect(boom.body.error.code).toBe('INTERNAL');
    expect(boom.body.error).not.toHaveProperty('stack');
  });
});

describe('error handler in production', () => {
  function buildWith(isProduction) {
    const app = express();
    app.get('/boom', () => {
      throw new Error('db password is hunter2');
    });
    app.use(createErrorHandler({ isProduction }));
    return app;
  }

  it('returns a generic message and no stack for unknown errors', async () => {
    const res = await request(buildWith(true)).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL', message: 'Internal server error' } });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('shows the real message outside production to help debugging', async () => {
    const res = await request(buildWith(false)).get('/boom');
    expect(res.body.error.message).toBe('db password is hunter2');
    expect(res.body.error).not.toHaveProperty('stack');
  });
});

describe('env validation: job and AI settings', () => {
  const base = {
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://localhost/x',
    JWT_ACCESS_SECRET: 'a'.repeat(16),
    JWT_REFRESH_SECRET: 'b'.repeat(16),
  };

  it('an empty GEMINI_API_KEY means "not configured", not an invalid environment', () => {
    expect(parseEnv({ ...base, GEMINI_API_KEY: '' }).GEMINI_API_KEY).toBeUndefined();
    expect(parseEnv({ ...base, GEMINI_API_KEY: 'k' }).GEMINI_API_KEY).toBe('k');
  });

  it('has the documented defaults', () => {
    const e = parseEnv(base);
    expect(e).toMatchObject({
      TZ_APP: 'Asia/Kolkata',
      JOB_POLL_MS: 2000,
      AI_DAILY_CALLS_PER_AGENCY: 40,
      AI_DAILY_CALLS_SANDBOX_AGENCY: 25,
      AI_DAILY_CALLS_GLOBAL: 250,
      AI_MIN_INTERVAL_MS: 6000,
    });
  });

  it('rejects a time zone that does not exist, and accepts a real one', () => {
    expect(() => parseEnv({ ...base, TZ_APP: 'Mars/Olympus' })).toThrow(/TZ_APP/);
    expect(parseEnv({ ...base, TZ_APP: 'UTC' }).TZ_APP).toBe('UTC');
  });

  it('rejects negative or fractional limits and a poll interval that would hammer the database', () => {
    for (const bad of [
      { AI_DAILY_CALLS_PER_AGENCY: '-1' },
      { AI_DAILY_CALLS_GLOBAL: '2.5' },
      { AI_MIN_INTERVAL_MS: '-5' },
      { JOB_POLL_MS: '10' },
    ]) {
      expect(() => parseEnv({ ...base, ...bad }), JSON.stringify(bad)).toThrow();
    }
    expect(parseEnv({ ...base, AI_DAILY_CALLS_PER_AGENCY: '0' }).AI_DAILY_CALLS_PER_AGENCY).toBe(0);
  });
});
