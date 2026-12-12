import { CAPABILITIES } from '../config/constants.js';
import { AppError } from '../utils/AppError.js';

// For services: throws 403 if the user's role lacks the capability. Call this AFTER the target
// resource has been resolved within the user's scope, so a foreign resource is a 404 first.
export function assertCapability(user, capability) {
  if (!CAPABILITIES[capability]?.includes(user.role)) {
    throw new AppError('FORBIDDEN', 'You do not have permission to do this');
  }
}

// For routes that have no resource to hide (e.g. POST /businesses): a plain role check.
// Routes with an :id must NOT use this; their service resolves scope first (404), then asserts.
export function requireCapability(capability) {
  const guard = (req, _res, next) => {
    if (!req.user) return next(new AppError('UNAUTHENTICATED', 'Authentication required'));
    try {
      assertCapability(req.user, capability);
      next();
    } catch (err) {
      next(err);
    }
  };
  guard.requiredCapability = capability; // marker for the route-structure test
  return guard;
}
