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
