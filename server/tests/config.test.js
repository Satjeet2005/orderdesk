import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('GET /api/v1/config', () => {
  it('says whether this is a demo deployment, and nothing else; never cached; no login needed', async () => {
    for (const demoMode of [true, false]) {
      const res = await request(createApp({ demoMode })).get('/api/v1/config');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ demoMode });
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });
  it('defaults to the DEMO_MODE setting of the server (off in tests)', async () => {
    expect((await request(createApp()).get('/api/v1/config')).body).toEqual({ demoMode: false });
  });
  it('only GET exists', async () => {
    expect((await request(createApp()).post('/api/v1/config').send({})).status).toBe(404);
  });
});
