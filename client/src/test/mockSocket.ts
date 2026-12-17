import type { SocketFactory, SocketLike, SocketOptions } from '../features/realtime/controller';

type Handler = (...args: unknown[]) => void;

/** A socket the test drives: `serverEmit('lead:created', {...})`, `serverEmit('connect')` and so on. */
export class MockSocket implements SocketLike {
  connected = false;
  active = true;
  disconnected = false;
  connectCalls = 0;
  private handlers = new Map<string, Handler[]>();
  constructor(
    readonly url: string | undefined,
    readonly options: SocketOptions,
  ) {}
  on(event: string, handler: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }
  connect() {
    this.connectCalls += 1;
    this.disconnected = false;
    return this;
  }
  disconnect() {
    this.connected = false;
    this.disconnected = true;
    return this;
  }
  /** What the server (or the network) does to this socket. */
  serverEmit(event: string, ...args: unknown[]) {
    if (event === 'connect') this.connected = true;
    if (event === 'disconnect') this.connected = false;
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }
  /** Asks for a token the way socket.io does on every connection attempt. */
  async handshakeToken(): Promise<string> {
    return new Promise((resolve) => this.options.auth((data) => resolve(data.token)));
  }
}

export function mockSocketFactory() {
  const sockets: MockSocket[] = [];
  const factory: SocketFactory = async (url, options) => {
    const socket = new MockSocket(url, options);
    sockets.push(socket);
    return socket;
  };
  return {
    factory,
    sockets,
    get last(): MockSocket {
      const s = sockets[sockets.length - 1];
      if (!s) throw new Error('no socket was created');
      return s;
    },
  };
}
