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
  createPublicFormLimiters,
} from './middleware/rateLimiters.js';
import { createApiRouter } from './routes/index.js';
import { defineRoute, publicRoute } from './routes/routeMeta.js';

// Rate limits are off in tests by default; the limiter test turns them on explicitly.
export function createApp({
  enableRateLimits = env.NODE_ENV !== 'test',
  publicFormLimits = {},
} = {}) {
  const app = express();

  // Number of proxy hops in front of the API; needed for correct req.ip (rate limiting).
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(pinoHttp({ logger }));
  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  defineRoute(app, 'get', '/health', publicRoute(), (_req, res) => res.json({ status: 'ok' }));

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
