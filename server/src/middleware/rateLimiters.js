import { rateLimit } from 'express-rate-limit';
import { AppError } from '../utils/AppError.js';

function build({ enabled, limit, message }) {
  return rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => !enabled,
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', message)),
  });
}

export const createGlobalLimiter = ({ enabled }) =>
  build({ enabled, limit: 100, message: 'Too many requests, please slow down' });

export const createAuthLimiter = ({ enabled }) =>
  build({ enabled, limit: 10, message: 'Too many attempts, please try again in a minute' });

// Public form submissions: per IP per hour (PUBLIC_FORM_RATE_PER_HOUR) and per form per day (500).
// In memory, so counters are per process and reset on restart: fine for one API instance.
export function createPublicFormLimiters({ enabled, perIpPerHour, perFormPerDay = 500 }) {
  const make = (extra) =>
    rateLimit({
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      skip: () => !enabled,
      ...extra,
    });
  return {
    ip: make({
      windowMs: 60 * 60 * 1000,
      limit: perIpPerHour,
      handler: (_req, _res, next) =>
        next(new AppError('RATE_LIMITED', 'Too many submissions, please try again later')),
    }),
    form: make({
      windowMs: 24 * 60 * 60 * 1000,
      limit: perFormPerDay,
      // Keyed by the resolved form (the router only reaches this after the form was found).
      keyGenerator: (req) => `form:${req.publicBusiness.form.publicKey}`,
      handler: (_req, _res, next) =>
        next(new AppError('RATE_LIMITED', 'This form is receiving too many submissions today')),
    }),
  };
}

// The simulated Meta webhook: per IP per minute. It is a public door, so it is limited before
// anything about the business is looked up.
export function createWebhookLimiter({ enabled, perMinute = 120 }) {
  return rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => !enabled,
    windowMs: 60 * 1000,
    limit: perMinute,
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', 'Too many webhook requests')),
  });
}
