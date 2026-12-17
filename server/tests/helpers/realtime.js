import http from 'node:http';
import jwt from 'jsonwebtoken';
import { io as connectClient } from 'socket.io-client';
import { env } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createRealtime } from '../../src/sockets/realtime.js';
import { setRealtime } from '../../src/sockets/events.js';

/** A real HTTP server with the API and Socket.io on an ephemeral port. */
export async function startRealtimeServer(options = {}) {
  const server = http.createServer(createApp());
  const realtime = createRealtime(server, { recheckMs: 3_600_000, ...options });
  setRealtime(realtime);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    realtime,
    server,
    async stop() {
      setRealtime(null);
      await new Promise((resolve) => realtime.close(resolve));
    },
  };
}

const clients = new Set();
export const closeClients = () => {
  for (const c of clients) c.close();
  clients.clear();
};

/**
 * Connects and resolves with `{ socket, error }`: `socket` when the handshake was accepted,
 * otherwise `error` (the connect_error message). Collects every event it receives in `socket.events`.
 */
export function connect(url, { token, auth, headers, query, transports = ['websocket'] } = {}) {
  return new Promise((resolve) => {
    const socket = connectClient(url, {
      transports,
      reconnection: false,
      forceNew: true,
      auth: auth ?? (token === undefined ? {} : { token }),
      extraHeaders: headers,
      query,
    });
    clients.add(socket);
    socket.events = [];
    socket.onAny((event, payload) => socket.events.push({ event, payload }));
    socket.once('connect', () => resolve({ socket }));
    socket.once('connect_error', (err) => resolve({ error: err.message, socket }));
    // an oversized handshake packet makes the server close the transport instead of answering
    socket.once('disconnect', (reason) => resolve({ error: `closed:${reason}`, socket }));
  });
}

export const nextDisconnect = (socket, ms = 3000) =>
  new Promise((resolve) => {
    if (socket.disconnected) return resolve(true);
    const timer = setTimeout(() => resolve(false), ms);
    socket.once('disconnect', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });

export const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `socket.events` holds an event of this name (or gives up). */
export async function waitForEvent(socket, name, ms = 2000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const hit = socket.events.find((e) => e.event === name);
    if (hit) return hit.payload;
    await settle(20);
  }
  return null;
}

/** An access token signed with the real secret, for any claims and lifetime. */
export const signToken = (
  claims,
  { expiresIn = '15m', secret = env.JWT_ACCESS_SECRET, ...rest } = {},
) =>
  jwt.sign(claims.payload ?? {}, secret, {
    subject: claims.sub,
    expiresIn,
    algorithm: 'HS256',
    ...rest,
  });
