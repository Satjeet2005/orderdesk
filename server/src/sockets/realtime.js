import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { loadLiveAccount } from '../services/liveAccount.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { logger } from '../utils/logger.js';

// Real-time events (PRD 17). One-way: the server tells a browser that something changed; the
// browser then refetches through the normal, authorised API. So no event carries personal data.
//
// Security model:
//  - The access token comes ONLY from the handshake's `auth.token`; role, agency and business are
//    read from the database, never from the token (same rules as the HTTP account gate).
//  - The server chooses the rooms: business users join `business:<id>`, agency admins `agency:<id>`.
//    Nothing a client sends can add or change a room.
//  - A socket is dropped when its token expires, when its account is deactivated, its business is
//    archived, a password change becomes pending, or its role or tenant changes.
//  - Browsers must come from the exact configured origin; connections are throttled per IP; packets
//    are tiny; the only client event accepted is `ping`.

const DENIED = 'unauthorized'; // one message for every handshake failure
const MAX_TOKEN_CHARS = 2048;
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The caller's IP. Behind `hops` trusted proxies, that is the entry `hops` places from the right of X-Forwarded-For. */
export function clientIp(req, hops = env.TRUST_PROXY_HOPS) {
  if (hops > 0) {
    const forwarded = String(req.headers?.['x-forwarded-for'] ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const entry = forwarded[forwarded.length - hops];
    if (entry) return entry;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

/**
 * @param {import('node:http').Server} httpServer
 * @param {object} [options]
 * @param {string[]} [options.origins]         exact browser origins allowed (default: CLIENT_ORIGIN)
 * @param {number} [options.recheckMs]         how often every live socket's account is re-read
 * @param {number} [options.connectPerMinute]  new connections per IP per minute
 * @param {number} [options.maxPerIp]          concurrent sockets per IP
 * @param {() => number} [options.nowMs]       clock, for tests
 */
export function createRealtime(
  httpServer,
  {
    origins = [env.CLIENT_ORIGIN],
    recheckMs = 60_000,
    connectPerMinute = 30,
    maxPerIp = 20,
    nowMs = () => Date.now(),
    trustProxyHops = env.TRUST_PROXY_HOPS,
  } = {},
) {
  const allowed = new Set(origins);
  const attempts = new Map(); // ip -> timestamps of recent new connection attempts
  const open = new Map(); // ip -> concurrent sockets
  const timers = new Map(); // socket.id -> expiry timer

  const io = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: 1024, // clients send nothing of size; a megabyte-sized packet is an attack
    connectTimeout: 10_000,
    cors: { origin: [...allowed], methods: ['GET', 'POST'] },
    allowRequest(req, callback) {
      // Browsers state where the page came from; it must be exactly the configured origin.
      // Non-browser clients send no Origin and prove themselves with the token alone.
      const origin = req.headers.origin;
      if (origin !== undefined && !allowed.has(origin)) {
        logger.info({ reason: 'origin' }, 'Socket refused');
        return callback('Forbidden origin', false);
      }
      // Throttle NEW sessions only (an upgrade of an existing session carries its sid).
      if (!/[?&]sid=/.test(req.url ?? '')) {
        const ip = clientIp({ headers: req.headers, socket: req.socket }, trustProxyHops);
        const now = nowMs();
        const recent = (attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
        if (recent.length >= connectPerMinute) {
          attempts.set(ip, recent);
          logger.info({ reason: 'throttle' }, 'Socket refused');
          return callback('Too many connections', false);
        }
        recent.push(now);
        attempts.set(ip, recent);
        if (attempts.size > 10_000) {
          for (const [key, times] of attempts) {
            if (times.every((t) => now - t >= 60_000)) attempts.delete(key);
          }
        }
      }
      return callback(null, true);
    },
  });

  // ---- handshake: token, then the live account
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_CHARS) {
        logger.info({ reason: 'auth' }, 'Socket refused');
        return next(new Error(DENIED));
      }
      const claims = verifyAccessToken(token);
      const { account, problem } = await loadLiveAccount(claims.sub);
      if (!account || problem) {
        logger.info({ reason: 'account' }, 'Socket refused');
        return next(new Error(DENIED));
      }
      socket.data = {
        userId: String(account._id),
        role: account.role,
        agencyId: String(account.agencyId),
        businessId: account.businessId ? String(account.businessId) : null,
        expiresAtMs: claims.exp * 1000,
      };
      return next();
    } catch {
      logger.info({ reason: 'auth' }, 'Socket refused');
      return next(new Error(DENIED)); // bad signature, expired, malformed, or a database hiccup: same answer
    }
  });

  io.on('connection', (socket) => {
    const ip = clientIp(
      { headers: socket.handshake.headers, socket: socket.conn.request.socket },
      trustProxyHops,
    );
    logger.debug({ role: socket.data.role }, 'Socket connected');
    open.set(ip, (open.get(ip) ?? 0) + 1);
    if (open.get(ip) > maxPerIp) {
      socket.disconnect(true);
    }

    // Rooms are chosen here, from the database values, and nowhere else.
    const { role, agencyId, businessId } = socket.data;
    socket.join(role === 'agency_admin' ? `agency:${agencyId}` : `business:${businessId}`);

    // Gone when the token runs out (the client reconnects with a fresh one).
    const remaining = socket.data.expiresAtMs - nowMs();
    const timer = setTimeout(
      () => {
        logger.debug({ role }, 'Socket token expired');
        socket.disconnect(true);
      },
      Math.min(Math.max(remaining, 0), MAX_TIMER_MS),
    );
    timer.unref?.();
    timers.set(socket.id, timer);

    // The client may only ping. Anything else (join, leave, emit...) ends the connection.
    socket.on('ping', (ack) => {
      if (typeof ack === 'function') ack('pong');
    });
    socket.onAny((event) => {
      if (event !== 'ping') socket.disconnect(true);
    });

    socket.on('disconnect', (reason) => {
      logger.debug({ reason }, 'Socket disconnected');
      clearTimeout(timers.get(socket.id));
      timers.delete(socket.id);
      open.set(ip, Math.max(0, (open.get(ip) ?? 1) - 1));
      if (open.get(ip) === 0) open.delete(ip);
    });
  });

  // ---- keep every live socket honest
  const sockets = () => [...io.sockets.sockets.values()];

  function disconnectWhere(predicate) {
    for (const socket of sockets()) if (predicate(socket.data)) socket.disconnect(true);
  }

  async function recheck() {
    const byUser = new Map();
    for (const socket of sockets()) {
      byUser.set(socket.data.userId, [...(byUser.get(socket.data.userId) ?? []), socket]);
    }
    for (const [userId, list] of byUser) {
      let verdict;
      try {
        verdict = await loadLiveAccount(userId);
      } catch {
        continue; // a database hiccup is not a reason to drop everyone
      }
      const { account, problem } = verdict;
      for (const socket of list) {
        const d = socket.data;
        const changed =
          !account ||
          problem ||
          account.role !== d.role ||
          String(account.agencyId) !== d.agencyId ||
          String(account.businessId ?? '') !== String(d.businessId ?? '');
        if (changed) socket.disconnect(true);
      }
    }
  }
  const sweeper = setInterval(() => {
    recheck().catch((err) => logger.error({ errName: err?.name }, 'Socket recheck failed'));
  }, recheckMs);
  sweeper.unref?.();

  return {
    io,
    /** Sends one event to the given rooms (a socket in two of them still gets it once). */
    emitTo(rooms, event, payload) {
      let target = io;
      for (const room of rooms) target = target.to(room);
      target.emit(event, payload);
    },
    disconnectUser: (userId) => disconnectWhere((d) => d.userId === String(userId)),
    disconnectBusiness: (businessId) => disconnectWhere((d) => d.businessId === String(businessId)),
    recheck,
    connectionCount: () => io.sockets.sockets.size,
    close: (callback) => {
      clearInterval(sweeper);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      return io.close(callback); // also closes the HTTP server
    },
  };
}
