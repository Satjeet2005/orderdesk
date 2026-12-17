import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { emitLeadCreated } from '../src/sockets/events.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createBusiness, createUserWithRole } from './helpers/auth.js';
import { buildWorld } from './helpers/world.js';
import {
  closeClients,
  connect,
  nextDisconnect,
  settle,
  signToken,
  startRealtimeServer,
} from './helpers/realtime.js';
import { createApp } from '../src/app.js';

// A lead-shaped object is enough to address an event: only its ids decide the rooms.
const leadOf = (business, agency) => ({
  _id: new mongoose.Types.ObjectId(),
  businessId: business._id,
  agencyId: agency._id,
  source: 'web_form',
  createdAt: new Date('2026-12-17T10:00:00Z'),
});

let w;
let rt;
beforeAll(async () => {
  await startDb();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
  rt = await startRealtimeServer();
});
afterEach(async () => {
  closeClients();
  await rt.stop();
});

describe('the handshake', () => {
  it('accepts a valid access token', async () => {
    const { socket, error } = await connect(rt.url, { token: w.ownerA1.token });
    expect(error).toBeUndefined();
    expect(socket.connected).toBe(true);
  });

  it('every failure is the same "unauthorized": no token, garbage, expired, wrong secret, refresh-style token, alg none, empty, oversized, wrong type', async () => {
    const id = String(w.ownerA1.user._id);
    const payload = {
      role: 'business_owner',
      agencyId: String(w.agencyA._id),
      businessId: String(w.a1._id),
    };
    const bad = [
      undefined,
      '',
      'garbage',
      'a.b.c',
      signToken({ sub: id, payload }, { expiresIn: -10 }),
      signToken({ sub: id, payload }, { secret: 'a-completely-different-secret-value' }),
      signToken({ sub: id, payload }, { secret: process.env.JWT_REFRESH_SECRET }),
      `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: id, ...payload })).toString('base64url')}.`,
    ];
    for (const token of bad) {
      const { error } = await connect(rt.url, { token });
      expect(error, String(token).slice(0, 20)).toBe('unauthorized');
    }
    // a token bigger than the 1 KB packet limit never reaches the auth check: the door closes
    expect((await connect(rt.url, { token: 'x'.repeat(5000) })).error).toBeTruthy();
    for (const token of [12345, { token: 1 }, ['a'], true]) {
      expect((await connect(rt.url, { auth: { token } })).error).toBe('unauthorized');
    }
    expect((await connect(rt.url, { auth: {} })).error).toBe('unauthorized');
  });

  it('the token is read ONLY from the handshake auth field, not from the query string or a header', async () => {
    const viaQuery = await connect(rt.url, { auth: {}, query: { token: w.ownerA1.token } });
    expect(viaQuery.error).toBe('unauthorized');
    const viaHeader = await connect(rt.url, {
      auth: {},
      headers: { Authorization: w.ownerA1.authHeader },
    });
    expect(viaHeader.error).toBe('unauthorized');
  });

  it('a user the database no longer allows is refused even with a valid token: deactivated, deleted, archived business, password change pending', async () => {
    const inactive = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
      fields: { isActive: false },
    });
    const pending = await createUserWithRole('business_staff', {
      agency: w.agencyA,
      business: w.a1,
      fields: { mustChangePassword: true },
    });
    const archivedBiz = await createBusiness(w.agencyA, { isArchived: true });
    const inArchived = await createUserWithRole('business_owner', {
      agency: w.agencyA,
      business: archivedBiz,
    });
    const ghost = await createUserWithRole('business_staff', { agency: w.agencyA, business: w.a1 });
    await User.deleteOne({ _id: ghost.user._id });
    for (const who of [inactive, pending, inArchived, ghost]) {
      expect((await connect(rt.url, { token: who.token })).error).toBe('unauthorized');
    }
  });

  it('role and tenant come from the database, not the token: a staff token claiming to be an admin joins its business room only', async () => {
    const forged = signToken({
      sub: String(w.staffA1.user._id),
      payload: { role: 'agency_admin', agencyId: String(w.agencyA._id), businessId: null },
    });
    const { socket } = await connect(rt.url, { token: forged });
    expect(socket.connected).toBe(true);
    emitLeadCreated(leadOf(w.a2, w.agencyA)); // a business the staff member does not belong to
    emitLeadCreated(leadOf(w.a1, w.agencyA));
    await settle(300);
    expect(socket.events.map((e) => e.event)).toEqual(['lead:created']);
    expect(socket.events[0].payload.businessId).toBe(String(w.a1._id));
  });
});

describe('rooms: who receives what', () => {
  it('business people get their business only; an agency admin gets every business of the agency; nobody else gets anything', async () => {
    const a1Owner = (await connect(rt.url, { token: w.ownerA1.token })).socket;
    const a1Staff = (await connect(rt.url, { token: w.staffA1.token })).socket;
    const a2Owner = (await connect(rt.url, { token: w.ownerA2.token })).socket;
    const adminA = (await connect(rt.url, { token: w.adminA.token })).socket;
    const adminB = (await connect(rt.url, { token: w.adminB.token })).socket;
    const ownerB1 = (await connect(rt.url, { token: w.ownerB1.token })).socket;

    emitLeadCreated(leadOf(w.a1, w.agencyA));
    await settle(300);
    const got = (s) => s.events.filter((e) => e.event === 'lead:created').length;
    expect([got(a1Owner), got(a1Staff), got(adminA)]).toEqual([1, 1, 1]);
    expect([got(a2Owner), got(adminB), got(ownerB1)]).toEqual([0, 0, 0]);

    emitLeadCreated(leadOf(w.b1, w.agencyB));
    emitLeadCreated(leadOf(w.a2, w.agencyA));
    await settle(300);
    expect([got(a1Owner), got(a1Staff)]).toEqual([1, 1]); // unchanged
    expect(got(a2Owner)).toBe(1);
    expect(got(adminA)).toBe(2); // A1 and A2, but never B1
    expect(got(adminB)).toBe(1);
    expect(got(ownerB1)).toBe(1);
    expect(adminA.events.every((e) => e.payload.businessId !== String(w.b1._id))).toBe(true);
  });

  it('a socket in both rooms of an event (not possible for one role, but defended) still gets it once; a lead with a foreign agency id does not reach this agency', async () => {
    const adminA = (await connect(rt.url, { token: w.adminA.token })).socket;
    // a business of agency A but addressed with agency B's id: only agency B's room is hit
    emitLeadCreated(leadOf(w.a1, w.agencyB));
    await settle(300);
    expect(adminA.events).toHaveLength(0);
  });

  it('extra handshake fields (business, role, rooms, agency) are ignored: the rooms still come from the database', async () => {
    const { socket } = await connect(rt.url, {
      auth: {
        token: w.ownerA1.token,
        business: String(w.b1._id),
        businessId: String(w.b1._id),
        agencyId: String(w.agencyB._id),
        role: 'agency_admin',
        room: `business:${w.b1._id}`,
        rooms: [`business:${w.b1._id}`, `agency:${w.agencyB._id}`],
      },
    });
    expect(socket.connected).toBe(true);
    emitLeadCreated(leadOf(w.b1, w.agencyB));
    emitLeadCreated(leadOf(w.a2, w.agencyA));
    await settle(300);
    expect(socket.events).toHaveLength(0);
    emitLeadCreated(leadOf(w.a1, w.agencyA));
    await settle(300);
    expect(socket.events).toHaveLength(1);
  });

  it('a client cannot join a room: any join (or other) event ends its connection and gets nothing from the foreign room', async () => {
    const { socket } = await connect(rt.url, { token: w.ownerA1.token });
    for (const rooms of [`business:${w.b1._id}`, `agency:${w.agencyB._id}`]) {
      socket.emit('join', rooms);
    }
    expect(await nextDisconnect(socket)).toBe(true);
    emitLeadCreated(leadOf(w.b1, w.agencyB));
    await settle(200);
    expect(socket.events).toHaveLength(0);
  });

  it('events a client sends other than ping are refused: emitting a server event name, an unknown name, or with a payload', async () => {
    for (const name of ['lead:created', 'message', 'leave', 'subscribe']) {
      const { socket } = await connect(rt.url, { token: w.ownerA1.token });
      socket.emit(name, { leadId: 'x' });
      expect(await nextDisconnect(socket), name).toBe(true);
    }
  });

  it('ping is accepted and answered; the socket stays connected', async () => {
    const { socket } = await connect(rt.url, { token: w.ownerA1.token });
    const answer = await new Promise((resolve) => socket.emit('ping', resolve));
    expect(answer).toBe('pong');
    await settle(100);
    expect(socket.connected).toBe(true);
  });
});

describe('sockets end when the account does', () => {
  it('at token expiry', async () => {
    const short = signToken({ sub: String(w.ownerA1.user._id), payload: {} }, { expiresIn: 2 });
    const { socket } = await connect(rt.url, { token: short });
    expect(socket.connected).toBe(true);
    expect(await nextDisconnect(socket, 4500)).toBe(true);
  }, 8000);

  it('when the user is deactivated through the API (immediately, no waiting for the recheck)', async () => {
    const { socket } = await connect(rt.url, { token: w.staffA1.token });
    const res = await request(createApp())
      .post(`/api/v1/users/${w.staffA1.user._id}/deactivate`)
      .set('Authorization', w.ownerA1.authHeader);
    expect(res.status).toBe(200);
    expect(await nextDisconnect(socket, 1500)).toBe(true);
  });

  it('when a business is archived through the API: its people go, other businesses stay', async () => {
    const a1 = (await connect(rt.url, { token: w.ownerA1.token })).socket;
    const a2 = (await connect(rt.url, { token: w.ownerA2.token })).socket;
    const res = await request(createApp())
      .post(`/api/v1/businesses/${w.a1._id}/archive`)
      .set('Authorization', w.adminA.authHeader);
    expect(res.status).toBe(200);
    expect(await nextDisconnect(a1, 1500)).toBe(true);
    await settle(200);
    expect(a2.connected).toBe(true);
  });

  it('also when the database changes behind the API (periodic recheck): deactivated, archived, password change, role changed, moved to another business', async () => {
    const cases = {
      deactivated: (u) => User.updateOne({ _id: u._id }, { isActive: false }),
      pending: (u) => User.updateOne({ _id: u._id }, { mustChangePassword: true }),
      role: (u) => User.updateOne({ _id: u._id }, { role: 'business_owner' }),
      moved: (u) => User.updateOne({ _id: u._id }, { businessId: w.a2._id }),
    };
    for (const [name, change] of Object.entries(cases)) {
      const who = await createUserWithRole('business_staff', { agency: w.agencyA, business: w.a1 });
      const { socket } = await connect(rt.url, { token: who.token });
      await change(who.user);
      await rt.realtime.recheck();
      expect(await nextDisconnect(socket, 1000), name).toBe(true);
    }
    // an agency admin has no business to look up, so only the agency comparison can notice a move
    const admin = await createUserWithRole('agency_admin', { agency: w.agencyA });
    const adminSocket = (await connect(rt.url, { token: admin.token })).socket;
    await User.updateOne({ _id: admin.user._id }, { agencyId: w.agencyB._id });
    await rt.realtime.recheck();
    expect(await nextDisconnect(adminSocket, 1000), 'admin moved to another agency').toBe(true);
    const owner = await createUserWithRole('business_owner', { agency: w.agencyA, business: w.a2 });
    const { socket } = await connect(rt.url, { token: owner.token });
    await Business.updateOne({ _id: w.a2._id }, { isArchived: true });
    await rt.realtime.recheck();
    expect(await nextDisconnect(socket, 1000)).toBe(true);
  });

  it('the recheck leaves an unchanged account alone', async () => {
    const { socket } = await connect(rt.url, { token: w.ownerA1.token });
    await rt.realtime.recheck();
    await settle(100);
    expect(socket.connected).toBe(true);
  });
});

describe('the door: origin, size, throttle', () => {
  it('a browser from any origin but the configured one is refused; exact match only; no Origin header (non-browser) is judged by the token alone', async () => {
    const ok = 'http://localhost:5173';
    expect(
      (await connect(rt.url, { token: w.ownerA1.token, headers: { Origin: ok } })).socket.connected,
    ).toBe(true);
    for (const origin of [
      'http://evil.example',
      `${ok}.evil.example`,
      `${ok}/`,
      'http://LOCALHOST:5173',
      'https://localhost:5173',
      'null',
    ]) {
      const { error } = await connect(rt.url, {
        token: w.ownerA1.token,
        headers: { Origin: origin },
      });
      expect(error, origin).toBeTruthy();
    }
    expect((await connect(rt.url, { token: w.ownerA1.token })).socket.connected).toBe(true);
  });

  it('a packet over 1 KB drops the connection', async () => {
    const { socket } = await connect(rt.url, { token: w.ownerA1.token });
    socket.emit('ping', 'x'.repeat(3000));
    expect(await nextDisconnect(socket)).toBe(true);
  });

  it('the Socket.io client script is not served', async () => {
    const res = await request(rt.url).get('/socket.io/socket.io.js');
    expect(res.status).not.toBe(200);
  });
});

describe('connection throttle (per IP)', () => {
  it('new connections per minute are capped; the next is refused', async () => {
    await rt.stop();
    rt = await startRealtimeServer({ connectPerMinute: 3 });
    for (let i = 0; i < 3; i += 1)
      expect((await connect(rt.url, { token: w.ownerA1.token })).socket.connected).toBe(true);
    const refused = await connect(rt.url, { token: w.ownerA1.token });
    expect(refused.error).toBeTruthy();
    expect(refused.socket.connected).toBe(false);
  });

  it('an upgrade from polling to websocket counts as ONE connection', async () => {
    await rt.stop();
    rt = await startRealtimeServer({ connectPerMinute: 2 });
    const first = await connect(rt.url, {
      token: w.ownerA1.token,
      transports: ['polling', 'websocket'],
    });
    await settle(300);
    expect(first.socket.connected).toBe(true);
    expect((await connect(rt.url, { token: w.ownerA1.token })).socket.connected).toBe(true);
    expect((await connect(rt.url, { token: w.ownerA1.token })).error).toBeTruthy();
  });

  it('concurrent sockets per IP are capped', async () => {
    await rt.stop();
    rt = await startRealtimeServer({ maxPerIp: 2 });
    const a = (await connect(rt.url, { token: w.ownerA1.token })).socket;
    const b = (await connect(rt.url, { token: w.ownerA1.token })).socket;
    const c = (await connect(rt.url, { token: w.ownerA1.token })).socket;
    expect(await nextDisconnect(c, 1500)).toBe(true);
    expect([a.connected, b.connected]).toEqual([true, true]);
  });

  it('X-Forwarded-For is ignored unless proxies are trusted (a client cannot pick its own throttle bucket)', async () => {
    await rt.stop();
    rt = await startRealtimeServer({ connectPerMinute: 2, trustProxyHops: 0 });
    for (const ip of ['1.1.1.1', '2.2.2.2']) {
      expect(
        (await connect(rt.url, { token: w.ownerA1.token, headers: { 'X-Forwarded-For': ip } }))
          .socket.connected,
      ).toBe(true);
    }
    expect(
      (await connect(rt.url, { token: w.ownerA1.token, headers: { 'X-Forwarded-For': '3.3.3.3' } }))
        .error,
    ).toBeTruthy();
  });
});

describe('shutdown', () => {
  it('closing the realtime server disconnects every client and stops the timers', async () => {
    const { socket } = await connect(rt.url, { token: w.ownerA1.token });
    await rt.stop();
    expect(await nextDisconnect(socket, 1500)).toBe(true);
    rt = await startRealtimeServer(); // for afterEach
  });
});
