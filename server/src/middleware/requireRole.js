import { AppError } from '../utils/AppError.js';

export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user) return next(new AppError('UNAUTHENTICATED', 'Authentication required'));
    if (!roles.includes(req.user.role)) {
      return next(new AppError('FORBIDDEN', 'You do not have permission to do this'));
    }
    next();
  };
