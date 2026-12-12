import { AppError } from '../utils/AppError.js';

export function notFound(req, _res, next) {
  next(new AppError('NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
}
