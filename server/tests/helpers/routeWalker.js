// Test-only: lists every route actually registered on an Express 4 app or router, by reading
// the router stack (an internal structure, which is why this lives in tests and fails loudly on
// anything it does not understand instead of guessing).
//
// Each result: { method: 'GET', path: '/api/v1/businesses/:id', meta, handlers }
// `meta` is the object attached by defineRoute (routes/routeMeta.js), or null if the route was
// registered without it. `handlers` is that route's real middleware chain, in order.

// "/api/v1" mounts compile to /^\/api\/v1\/?(?=\/|$)/i. Turn that back into "/api/v1".
export function mountPathOf(layer) {
  if (layer.keys?.length) {
    throw new Error('routeWalker: mounts with params are not supported: ' + layer.regexp);
  }
  if (layer.regexp?.fast_slash) return '';
  const source = layer.regexp.source;
  const match = /^\^(.*)\\\/\?\(\?=\\\/\|\$\)$/.exec(source);
  if (!match) throw new Error(`routeWalker: cannot read mount path from ${source}`);
  const path = match[1].replaceAll('\\/', '/');
  if (/[()[\]*+?|\\]/.test(path)) {
    throw new Error(`routeWalker: unsupported mount pattern ${source}`);
  }
  return path;
}

const joinPaths = (prefix, path) => {
  const joined = `${prefix}/${path}`.replace(/\/+/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
};

function walk(stack, prefix, out) {
  for (const layer of stack) {
    if (layer.route) {
      const { route } = layer;
      if (typeof route.path !== 'string') {
        throw new Error('routeWalker: only string route paths are supported');
      }
      for (const method of Object.keys(route.methods).filter((m) => route.methods[m])) {
        const handlers = route.stack
          .filter((l) => !l.method || l.method === method)
          .map((l) => l.handle);
        out.push({
          method: method.toUpperCase(),
          path: joinPaths(prefix, route.path),
          meta: handlers.find((h) => h.routeMeta)?.routeMeta ?? null,
          handlers,
        });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      walk(layer.handle.stack, joinPaths(prefix, mountPathOf(layer)), out);
    }
  }
}

export function enumerateRoutes(appOrRouter) {
  const root = appOrRouter._router ?? appOrRouter; // Express 4 apps keep their router here
  if (!root?.stack) throw new Error('routeWalker: not an Express app or router');
  const out = [];
  walk(root.stack, '', out);
  return out;
}

export const routeKey = (r) => `${r.method} ${r.path}`;
