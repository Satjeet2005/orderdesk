import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../utils/AppError.js';

// Factory so production behavior is testable without re-importing with a different env.
// Every error leaves the API in { error: { code, message, details? } } shape.
export function createErrorHandler({ isProduction }) {
  return function errorHandler(err, _req, res, _next) {
    let appError = err;

    if (err?.type === 'entity.too.large') {
      appError = new AppError('VALIDATION_ERROR', 'Request body too large');
    } else if (err?.type === 'entity.parse.failed') {
      appError = new AppError('VALIDATION_ERROR', 'Malformed JSON body');
    } else if (!(err instanceof AppError)) {
      // Unknown error: log the real thing, never leak internals in production.
      logger.error({ err }, 'Unhandled error');
      const message = isProduction ? 'Internal server error' : String(err?.message);
      appError = new AppError('INTERNAL', message);
    }

    const body = { error: { code: appError.code, message: appError.message } };
    if (appError.details !== undefined) body.error.details = appError.details;
    res.status(appError.status).json(body);
  };
}

export const errorHandler = createErrorHandler({ isProduction: env.NODE_ENV === 'production' });
