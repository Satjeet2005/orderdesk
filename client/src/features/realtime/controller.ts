// The connection itself, with no React in it: connects with a token that is fetched fresh for
// every attempt, reports its state, forwards the three lead events, and reports each reconnect so
// the caller can refetch (events are never replayed, so a gap is closed by reading again).

export const LEAD_EVENTS = ['lead:created', 'lead:triaged', 'lead:updated'] as const;
export type LeadEventName = (typeof LEAD_EVENTS)[number];

export type ConnectionState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline';

/** The part of a socket.io client socket this code uses (a mock implements the same). */
export interface SocketLike {
  connected: boolean;
  /** False once the socket will not try again by itself (for example after a refused handshake). */
  active?: boolean;
  on(event: string, handler: (...args: unknown[]) => void): unknown;
  connect(): unknown;
  disconnect(): unknown;
}

export interface SocketOptions {
  auth: (cb: (data: { token: string }) => void) => void;
}
export type SocketFactory = (
  url: string | undefined,
  options: SocketOptions,
) => Promise<SocketLike>;

export interface ControllerOptions {
  factory: SocketFactory;
  url?: string;
  getToken: () => Promise<string>;
  onState: (state: ConnectionState) => void;
  onEvent: (name: LeadEventName, payload: unknown) => void;
  /** Connected again after a gap: refetch what the events may have missed. */
  onReconnect: () => void;
  isOnline?: () => boolean;
  /** Waits (ms) before retrying a refused handshake or a server-side disconnect, last one repeats. */
  retryDelays?: number[];
  /** After this many failed attempts in a row the state is "offline". */
  offlineAfter?: number;
}

export interface Controller {
  start(): void;
  stop(): void;
}

export function createController(options: ControllerOptions): Controller {
  const {
    factory,
    url,
    getToken,
    onState,
    onEvent,
    onReconnect,
    isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine),
    retryDelays = [1000, 2000, 5000, 10_000, 30_000],
    offlineAfter = 3,
  } = options;

  let socket: SocketLike | null = null;
  let stopped = false;
  let everConnected = false;
  let sawFailure = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const set = (state: ConnectionState) => {
    if (!stopped) onState(state);
  };

  const scheduleConnect = () => {
    if (stopped || retry || !socket) return;
    const delay = retryDelays[Math.min(failures, retryDelays.length - 1)] ?? 1000;
    retry = setTimeout(() => {
      retry = null;
      if (!stopped) socket?.connect();
    }, delay);
  };

  return {
    start() {
      stopped = false;
      set('connecting');
      void factory(url, {
        // Asked again for every attempt, automatic reconnects included.
        auth: (cb) => {
          void getToken()
            .then((token) => cb({ token }))
            .catch(() => cb({ token: '' }));
        },
      })
        .then((created) => {
          if (stopped) {
            created.disconnect();
            return;
          }
          socket = created;
          created.on('connect', () => {
            if (stopped) return;
            failures = 0;
            set('live');
            if (everConnected || sawFailure) onReconnect();
            everConnected = true;
          });
          created.on('disconnect', (reason) => {
            if (stopped) return;
            set(isOnline() ? 'reconnecting' : 'offline');
            // The server ended it (token expiry, deactivation): socket.io does not retry that by itself.
            if (reason === 'io server disconnect') scheduleConnect();
          });
          created.on('connect_error', () => {
            if (stopped) return;
            sawFailure = true;
            failures += 1;
            set(!isOnline() || failures >= offlineAfter ? 'offline' : 'reconnecting');
            // A refused handshake is final for socket.io; retrying is up to us.
            if (created.active === false) scheduleConnect();
          });
          for (const name of LEAD_EVENTS) {
            created.on(name, (payload) => {
              if (!stopped) onEvent(name, payload);
            });
          }
        })
        .catch(() => set('offline'));
    },
    stop() {
      stopped = true;
      if (retry) clearTimeout(retry);
      retry = null;
      socket?.disconnect();
      socket = null;
    },
  };
}

/** The real socket.io client, loaded only when a signed-in user needs it (never on /f/* pages). */
export const defaultSocketFactory: SocketFactory = async (url, options) => {
  const { io } = await import('socket.io-client');
  return io(url ?? '', {
    auth: options.auth,
    reconnection: true,
    withCredentials: false, // the token travels in the handshake, never a cookie
  }) as unknown as SocketLike;
};
