import { describe, it, expect } from 'vitest';
import express, { Router } from 'express';
import { defineRoute, publicRoute, capabilityRoute, selfRoute } from '../src/routes/routeMeta.js';
import { enumerateRoutes, mountPathOf, routeKey } from './helpers/routeWalker.js';

const noop = (_req, res) => res.end();

describe('routeWalker', () => {
  it('finds routes in nested routers, with param routes and joined paths', () => {
    const inner = Router();
    inner.get('/', noop);
    inner.post('/:id/archive', noop);
    const mid = Router();
    mid.use('/items', inner);
    mid.get('/:id', noop);
    const app = express();
    app.use('/api/v1', mid);
    app.get('/health', noop);

    expect(enumerateRoutes(app).map(routeKey).sort()).toEqual(
      [
        'GET /api/v1/items',
        'POST /api/v1/items/:id/archive',
        'GET /api/v1/:id',
        'GET /health',
      ].sort(),
    );
  });

  it('works on a bare Router, and with middleware layers mixed in', () => {
    const router = Router();
    router.use((_req, _res, next) => next());
    router.use('/a', (_req, _res, next) => next()); // a plain middleware mount, not a router
    router.get('/x', noop);
    expect(enumerateRoutes(router).map(routeKey)).toEqual(['GET /x']);
  });

  it('lists every method of a route() chain separately, each with its own handlers', () => {
    const router = Router();
    const onlyGet = (_req, _res, next) => next();
    router.route('/r').get(onlyGet, noop).post(noop);
    const routes = enumerateRoutes(router);
    expect(routes.map(routeKey).sort()).toEqual(['GET /r', 'POST /r']);
    expect(routes.find((r) => r.method === 'GET').handlers).toContain(onlyGet);
    expect(routes.find((r) => r.method === 'POST').handlers).not.toContain(onlyGet);
  });

  it('reports routes registered WITHOUT metadata as meta: null, and tagged ones with it', () => {
    const router = Router();
    router.get('/plain', noop);
    defineRoute(router, 'get', '/tagged', publicRoute(), noop);
    defineRoute(router, 'post', '/cap', capabilityRoute('business:create'), noop);
    defineRoute(router, 'get', '/me', selfRoute({ passwordChangeExempt: true }), noop);
    const byKey = Object.fromEntries(enumerateRoutes(router).map((r) => [routeKey(r), r.meta]));
    expect(byKey['GET /plain']).toBeNull();
    expect(byKey['GET /tagged']).toEqual({ kind: 'public' });
    expect(byKey['POST /cap']).toEqual({ kind: 'capability', capability: 'business:create' });
    expect(byKey['GET /me']).toEqual({ kind: 'self', passwordChangeExempt: true });
  });

  it('fails loudly (instead of guessing) on mounts it cannot read', () => {
    const app = express();
    app.use('/t/:tenant', Router().get('/x', noop));
    expect(() => enumerateRoutes(app)).toThrow(/params are not supported/);
    expect(() => enumerateRoutes({})).toThrow(/not an Express app/);
  });

  it('mountPathOf reads simple and root mounts', () => {
    const app = express();
    app.use('/api/v1', Router());
    app.use(Router());
    const layers = app._router.stack.filter((l) => l.name === 'router');
    expect(layers.map(mountPathOf)).toEqual(['/api/v1', '']);
  });
});

describe('defineRoute', () => {
  it('refuses a route without valid access metadata, and unknown capabilities', () => {
    const router = Router();
    expect(() => defineRoute(router, 'get', '/x', undefined, noop)).toThrow(
      /needs access metadata/,
    );
    expect(() => defineRoute(router, 'get', '/x', { kind: 'open' }, noop)).toThrow(
      /needs access metadata/,
    );
    expect(() => capabilityRoute('leads:fly')).toThrow(/Unknown capability/);
  });

  it('registers a working route (the tag handler passes control on)', async () => {
    const router = Router();
    defineRoute(router, 'get', '/ok', publicRoute(), (_req, res) => res.json({ ok: true }));
    const app = express().use(router);
    const request = (await import('supertest')).default;
    expect((await request(app).get('/ok')).body).toEqual({ ok: true });
  });
});
