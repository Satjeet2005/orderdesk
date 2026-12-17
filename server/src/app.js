import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import {
  createAuthLimiter,
  createGlobalLimiter,
  createWebhookLimiter,
  createPublicFormLimiters,
} from './middleware/rateLimiters.js';
import { createApiRouter } from './routes/index.js';
import { createWebhookRouter } from './routes/webhookRoutes.js';
import { defineRoute, publicRoute } from './routes/routeMeta.js';

// Rate limits are off in tests by default; the limiter test turns them on explicitly.
export function createApp({
  enableRateLimits = env.NODE_ENV !== 'test',
  publicFormLimits = {},
  webhookPerMinute = 120,
  demoMode = env.DEMO_MODE,
} = {}) {
  const app = express();

  // Number of proxy hops in front of the API; needed for correct req.ip (rate limiting).
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  // Request logs carry the method and the PATH only: never the query string (it can hold a search
  // for a person's name or phone), headers or body.
  app.use(
    pinoHttp({
      logger,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: String(req.url).split('?')[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
  // Webhooks read their own raw body (the signature covers the exact bytes), so they are mounted
  // before the JSON parser; the JSON parser never sees them.
  app.use(
    '/api/v1/webhooks',
    createWebhookRouter({
      limiter: createWebhookLimiter({ enabled: enableRateLimits, perMinute: webhookPerMinute }),
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  defineRoute(app, 'get', '/health', publicRoute(), (_req, res) => res.json({ status: 'ok' }));

  // What the browser needs to know about this deployment before anyone signs in. One boolean, no
  // secrets, no tenant data; never cached, so a switch of DEMO_MODE shows at once.
  defineRoute(app, 'get', '/api/v1/config', publicRoute(), (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ demoMode });
  });

  app.use(createGlobalLimiter({ enabled: enableRateLimits }));
  app.use(
    '/api/v1',
    createApiRouter({
      authLimiter: createAuthLimiter({ enabled: enableRateLimits }),
      publicLimiters: createPublicFormLimiters({
        enabled: enableRateLimits,
        perIpPerHour: env.PUBLIC_FORM_RATE_PER_HOUR,
        ...publicFormLimits,
      }),
    }),
  );

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
