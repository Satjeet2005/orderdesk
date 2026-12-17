import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSocketFactory } from '../../test/mockSocket';
import { createController, type ConnectionState } from './controller';

function setup(over: Partial<Parameters<typeof createController>[0]> = {}) {
  const sock = mockSocketFactory();
  const states: ConnectionState[] = [];
  const events: [string, unknown][] = [];
  let reconnects = 0;
  let tokens = 0;
  const controller = createController({
    factory: sock.factory,
    getToken: async () => `token-${++tokens}`,
    onState: (s) => states.push(s),
    onEvent: (n, p) => events.push([n, p]),
    onReconnect: () => (reconnects += 1),
    isOnline: () => true,
    retryDelays: [100, 200],
    ...over,
  });
  return { sock, states, events, controller, reconnects: () => reconnects, tokens: () => tokens };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('connection controller', () => {
  it('goes connecting -> live, and the first connect is not a "reconnect"', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('connect');
    expect(t.states).toEqual(['connecting', 'live']);
    expect(t.reconnects()).toBe(0);
  });

  it('asks for a fresh token on EVERY attempt, not once', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    expect(await t.sock.last.handshakeToken()).toBe('token-1');
    expect(await t.sock.last.handshakeToken()).toBe('token-2');
    expect(t.tokens()).toBe(2);
  });

  it('a failing token lookup sends an empty token instead of hanging', async () => {
    const t = setup({ getToken: async () => Promise.reject(new Error('x')) });
    t.controller.start();
    await flush();
    expect(await t.sock.last.handshakeToken()).toBe('');
  });

  it('every connect after a gap is a reconnect (once per connect)', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('connect');
    t.sock.last.serverEmit('disconnect', 'transport close');
    expect(t.states.at(-1)).toBe('reconnecting');
    t.sock.last.serverEmit('connect');
    expect(t.reconnects()).toBe(1);
    t.sock.last.serverEmit('disconnect', 'transport close');
    t.sock.last.serverEmit('connect');
    expect(t.reconnects()).toBe(2);
  });

  it('a first connect that only succeeds after failures also refetches', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('connect_error', new Error('x'));
    t.sock.last.serverEmit('connect');
    expect(t.reconnects()).toBe(1);
  });

  it('the server ending the connection (token expiry, deactivation) is retried by us after a delay', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('connect');
    t.sock.last.serverEmit('disconnect', 'io server disconnect');
    expect(t.sock.last.connectCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(99);
    expect(t.sock.last.connectCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(t.sock.last.connectCalls).toBe(1);
  });

  it('a refused handshake is retried with a growing delay; three failures in a row mean offline', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    const s = t.sock.last;
    s.active = false;
    s.serverEmit('connect_error', new Error('unauthorized'));
    expect(t.states.at(-1)).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(200);
    expect(s.connectCalls).toBe(1);
    s.serverEmit('connect_error', new Error('unauthorized'));
    s.serverEmit('connect_error', new Error('unauthorized'));
    expect(t.states.at(-1)).toBe('offline');
    // the delay after the second failure is the longer one, and it caps there
    await vi.advanceTimersByTimeAsync(199);
    expect(s.connectCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(s.connectCalls).toBe(2);
  });

  it('a success resets the failure count', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('connect_error', new Error('x'));
    t.sock.last.serverEmit('connect_error', new Error('x'));
    t.sock.last.serverEmit('connect');
    t.sock.last.serverEmit('connect_error', new Error('x'));
    expect(t.states.at(-1)).toBe('reconnecting');
  });

  it('a browser that is offline shows offline at once', async () => {
    const t = setup({ isOnline: () => false });
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('disconnect', 'transport close');
    expect(t.states.at(-1)).toBe('offline');
  });

  it('forwards the three lead events, and only those', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    t.sock.last.serverEmit('lead:created', { a: 1 });
    t.sock.last.serverEmit('lead:triaged', { a: 2 });
    t.sock.last.serverEmit('lead:updated', { a: 3 });
    t.sock.last.serverEmit('something:else', { a: 4 });
    expect(t.events).toEqual([
      ['lead:created', { a: 1 }],
      ['lead:triaged', { a: 2 }],
      ['lead:updated', { a: 3 }],
    ]);
  });

  it('stop disconnects, cancels a pending retry, and ignores everything after', async () => {
    const t = setup();
    t.controller.start();
    await flush();
    const s = t.sock.last;
    s.serverEmit('connect');
    s.serverEmit('disconnect', 'io server disconnect');
    t.controller.stop();
    expect(s.disconnected).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.connectCalls).toBe(0);
    const before = t.states.length;
    s.serverEmit('lead:created', { leadId: 'x', businessId: 'b' });
    s.serverEmit('connect');
    s.serverEmit('connect_error', new Error('x'));
    expect(t.events).toEqual([]);
    expect(t.states).toHaveLength(before);
    expect(t.reconnects()).toBe(0);
  });

  it('stopping before the socket exists closes it as soon as it does', async () => {
    const t = setup();
    t.controller.start();
    t.controller.stop();
    await flush();
    expect(t.sock.last.disconnected).toBe(true);
  });
});
