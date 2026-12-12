import { CAPABILITIES } from '../config/constants.js';

// Every route is registered through defineRoute with an explicit access declaration, so there is
// no such thing as a route whose protection was simply forgotten:
//   publicRoute()                      no login needed (login, signup, health, cookie-based refresh)
//   selfRoute({ passwordChangeExempt }) any logged-in user acting on their OWN account (no
//                                      capability, no tenant resource): me, change-password
//   capabilityRoute('business:create') needs that capability from PRD 2.2 (config/constants.js)
// The isolation test suite reads this metadata (plus the real Express router stack) and fails if
// a route has none, or has no isolation entry.

export const publicRoute = () => ({ kind: 'public' });

export const selfRoute = ({ passwordChangeExempt = false } = {}) => ({
  kind: 'self',
  passwordChangeExempt,
});

export function capabilityRoute(capability) {
  if (!CAPABILITIES[capability]) throw new Error(`Unknown capability "${capability}"`);
  return { kind: 'capability', capability };
}

const KINDS = ['public', 'self', 'capability'];

/**
 * router.get/post/... plus metadata. `router` may be an Express app or Router.
 * The metadata rides on a no-op first handler, where the test suite can find it.
 */
export function defineRoute(router, method, path, meta, ...handlers) {
  if (!meta || !KINDS.includes(meta.kind)) {
    throw new Error(`Route ${method.toUpperCase()} ${path} needs access metadata`);
  }
  const tag = (_req, _res, next) => next();
  tag.routeMeta = meta;
  return router[method](path, tag, ...handlers);
}
