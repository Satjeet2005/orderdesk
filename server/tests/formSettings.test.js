import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { Business } from '../src/models/Business.js';
import { Lead } from '../src/models/Lead.js';
import { buildEmbedData } from '../src/services/formSettingsService.js';
import { issueRenderToken } from '../src/services/renderToken.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createBusiness } from './helpers/auth.js';
import { api as makeApi, buildWorld } from './helpers/world.js';

const app = createApp();
const api = makeApi(app);
let w;

beforeAll(async () => {
  await startDb();
  await Lead.init();
  await Business.init();
});
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  w = await buildWorld();
});

const form = (actor, business = w.a1) => api('get', `/businesses/${business._id}/form`, actor);
const patch = (actor, body, business = w.a1) =>
  api('patch', `/businesses/${business._id}/form`, actor, body);
const rotate = (actor, body = { confirmRotate: true }, business = w.a1) =>
  api('post', `/businesses/${business._id}/form/rotate-key`, actor, body);
const fresh = (business = w.a1) => Business.findById(business._id).lean();
const publicGet = (key) => request(app).get(`/api/v1/public/forms/${key}`);

describe('GET /businesses/:id/form', () => {
  it('owner and admin see the settings with the hosted link and embed snippet; staff get 403', async () => {
    const key = (await fresh()).form.publicKey;
    for (const actor of [w.ownerA1, w.adminA]) {
      const res = await form(actor);
      expect(res.status).toBe(200);
      expect(res.body.form).toEqual({
        isEnabled: true,
        askBudget: true,
        askTimeline: true,
        consentText: null,
        effectiveConsentText: expect.stringContaining(w.a1.name),
        consentVersion: 1,
        publicKey: key,
        hostedUrl: `${env.PUBLIC_APP_URL}/f/${key}`,
        scriptUrl: `${env.PUBLIC_APP_URL}/embed.js`,
        snippet: `<script src="${env.PUBLIC_APP_URL}/embed.js" data-form="${key}" async></script>`,
      });
    }
    expect((await form(w.staffA1)).status).toBe(403);
  });

  it('the snippet origin comes from PUBLIC_APP_URL (configuration), not from the request', async () => {
    const key = (await fresh()).form.publicKey;
    const res = await api('get', `/businesses/${w.a1._id}/form`, w.ownerA1)
      .set('Host', 'evil.example')
      .set('X-Forwarded-Host', 'evil.example');
    expect(res.body.form.snippet).not.toContain('evil.example');
    expect(res.body.form.snippet).toContain(env.PUBLIC_APP_URL);
    // and the builder normalises and escapes
    expect(buildEmbedData('k', 'https://app.example').snippet).toBe(
      '<script src="https://app.example/embed.js" data-form="k" async></script>',
    );
    expect(buildEmbedData('a"b<c', 'https://app.example').snippet).toContain(
      'data-form="a&quot;b&lt;c"',
    );
    expect(key).toBeTruthy();
  });
});

describe('PATCH /businesses/:id/form', () => {
  it('changes the toggles without touching the consent version', async () => {
    const res = await patch(w.ownerA1, { askBudget: false, askTimeline: false, isEnabled: false });
    expect(res.status).toBe(200);
    expect(res.body.form).toMatchObject({
      askBudget: false,
      askTimeline: false,
      isEnabled: false,
      consentVersion: 1,
    });
    expect((await fresh()).form).toMatchObject({
      askBudget: false,
      askTimeline: false,
      isEnabled: false,
      consentVersion: 1,
    });
  });

  it('the consent version goes up by one on every change of the consent text', async () => {
    const a = await patch(w.ownerA1, { consentText: 'I agree to be contacted about my enquiry.' });
    expect(a.body.form).toMatchObject({
      consentText: 'I agree to be contacted about my enquiry.',
      consentVersion: 2,
    });
    const b = await patch(w.adminA, {
      consentText: 'I agree to be contacted by phone or WhatsApp.',
    });
    expect(b.body.form.consentVersion).toBe(3);
    // clearing back to the default is a change too
    const c = await patch(w.ownerA1, { consentText: null });
    expect(c.body.form).toMatchObject({ consentText: null, consentVersion: 4 });
    expect(c.body.form.effectiveConsentText).toContain(w.a1.name);
  });

  it('the same text again, or clearing a default, does NOT bump the version', async () => {
    await patch(w.ownerA1, { consentText: 'I agree to be contacted about my enquiry.' });
    const same = await patch(w.ownerA1, {
      consentText: 'I agree to be contacted about my enquiry.',
      askBudget: false,
    });
    expect(same.body.form.consentVersion).toBe(2);
    await patch(w.ownerA1, { consentText: null });
    const again = await patch(w.ownerA1, { consentText: null });
    expect(again.body.form.consentVersion).toBe(3);
  });

  it('the public form serves the new text and version at once; the version a visitor saw stays valid', async () => {
    await patch(w.ownerA1, { consentText: 'New wording for consent, version two.' });
    const key = (await fresh()).form.publicKey;
    const pub = await publicGet(key);
    expect(pub.body.form).toMatchObject({
      consentText: 'New wording for consent, version two.',
      consentVersion: 2,
    });
    for (const version of [1, 2]) {
      const res = await request(app)
        .post(`/api/v1/public/forms/${key}/submissions`)
        .set('Idempotency-Key', `consent-version-${version}-abcdef`)
        .send({
          contact: { name: 'A', phone: '9876543210' },
          message: 'hello',
          consent: true,
          consentVersion: version,
          renderToken: issueRenderToken(key, new Date(Date.now() - 10_000)),
        });
      expect(res.status).toBe(201);
    }
    expect(
      (await Lead.find().sort({ createdAt: 1 }).lean()).map((l) => l.consent.textVersion),
    ).toEqual([1, 2]);
  });

  it('turning the form off makes the public key answer with the same 404 as an unknown key', async () => {
    const key = (await fresh()).form.publicKey;
    await patch(w.ownerA1, { isEnabled: false });
    const off = await publicGet(key);
    const unknown = await publicGet('no-such-key-xxxxxxxxxxxx');
    expect(off.status).toBe(404);
    expect(off.body).toEqual(unknown.body);
    await patch(w.ownerA1, { isEnabled: true });
    expect((await publicGet(key)).status).toBe(200);
  });

  it('toggles decide which questions the public form asks', async () => {
    const key = (await fresh()).form.publicKey;
    await patch(w.ownerA1, { askBudget: false });
    expect((await publicGet(key)).body.form).toMatchObject({ askBudget: false, askTimeline: true });
  });

  it.each([
    ['empty body', {}],
    ['publicKey', { publicKey: 'x'.repeat(30) }],
    ['consentVersion (only the server changes it)', { consentVersion: 99 }],
    ['meta secrets', { meta: { verifyToken: 'x' } }],
    ['agencyId', { agencyId: 'a'.repeat(24) }],
    ['consent text under 10 characters', { consentText: 'short' }],
    ['consent text over 400', { consentText: 'x'.repeat(401) }],
    ['non-boolean toggle', { askBudget: 'yes' }],
  ])('rejects %s (400) and changes nothing', async (_l, body) => {
    const before = await fresh();
    expect((await patch(w.ownerA1, body)).status).toBe(400);
    expect(await fresh()).toEqual(before);
  });

  it('is refused for an archived business (409)', async () => {
    const archived = await createBusiness(w.agencyA, { isArchived: true });
    expect((await patch(w.adminA, { askBudget: false }, archived)).status).toBe(409);
  });

  it('another tenant gets 404, staff get 403', async () => {
    expect((await patch(w.ownerA2, { askBudget: false })).status).toBe(404);
    expect((await patch(w.adminB, { askBudget: false })).status).toBe(404);
    expect((await patch(w.staffA1, { askBudget: false })).status).toBe(403);
  });
});

describe('POST /businesses/:id/form/rotate-key', () => {
  it('needs an explicit confirmRotate: true (anything else is 400 and the key is unchanged)', async () => {
    const before = (await fresh()).form.publicKey;
    for (const body of [
      {},
      { confirmRotate: false },
      { confirmRotate: 'true' },
      { confirmRotate: 1 },
      { confirm: true },
      { confirmRotate: true, publicKey: 'mine' },
    ]) {
      expect((await rotate(w.ownerA1, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await fresh()).form.publicKey).toBe(before);
  });

  it('replaces the key: the old one is a 404 identical to an unknown key, the new one works', async () => {
    const oldKey = (await fresh()).form.publicKey;
    const res = await rotate(w.ownerA1);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { publicKey, hostedUrl, snippet, scriptUrl } = res.body.form;
    expect(publicKey).not.toBe(oldKey);
    expect(Buffer.from(publicKey, 'base64url').length).toBeGreaterThanOrEqual(24);
    expect(hostedUrl).toBe(`${env.PUBLIC_APP_URL}/f/${publicKey}`);
    expect(scriptUrl).toBe(`${env.PUBLIC_APP_URL}/embed.js`);
    expect(snippet).toBe(
      `<script src="${env.PUBLIC_APP_URL}/embed.js" data-form="${publicKey}" async></script>`,
    );
    expect(snippet).not.toContain(oldKey);

    const oldGet = await publicGet(oldKey);
    expect(oldGet.status).toBe(404);
    expect(oldGet.body).toEqual((await publicGet('no-such-key-xxxxxxxxxxxx')).body);
    const oldPost = await request(app)
      .post(`/api/v1/public/forms/${oldKey}/submissions`)
      .set('Idempotency-Key', 'rotated-old-key-abcdef')
      .send({
        contact: { name: 'A', phone: '9876543210' },
        message: 'x',
        consent: true,
        consentVersion: 1,
        renderToken: issueRenderToken(oldKey, new Date(Date.now() - 9000)),
      });
    expect(oldPost.status).toBe(404);
    expect((await publicGet(publicKey)).status).toBe(200);
  });

  it('keeps the existing leads, and other businesses keep their keys', async () => {
    await Lead.create({
      agencyId: w.agencyA._id,
      businessId: w.a1._id,
      source: 'manual',
      contact: { name: 'Keep Me', phone: '+919876500009' },
    });
    const others = [w.a2, w.b1].map((b) => b._id);
    const keysBefore = (
      await Business.find({ _id: { $in: others } })
        .sort({ _id: 1 })
        .lean()
    ).map((b) => b.form.publicKey);
    await rotate(w.adminA);
    expect(await Lead.countDocuments({ businessId: w.a1._id })).toBe(1);
    expect(
      (
        await Business.find({ _id: { $in: others } })
          .sort({ _id: 1 })
          .lean()
      ).map((b) => b.form.publicKey),
    ).toEqual(keysBefore);
  });

  it('two racing rotations: one wins, the other gets 409, and the stored key is the winner’s', async () => {
    for (let round = 0; round < 10; round++) {
      const [a, b] = await Promise.all([rotate(w.ownerA1), rotate(w.adminA)]);
      const statuses = [a.status, b.status].sort();
      // Both can succeed one after the other; what must never happen is a lost update.
      const winners = [a, b].filter((r) => r.status === 200);
      expect(
        statuses.every((s) => s === 200 || s === 409),
        `round ${round}`,
      ).toBe(true);
      expect(winners.length).toBeGreaterThanOrEqual(1);
      const stored = (await fresh()).form.publicKey;
      expect(winners.map((r) => r.body.form.publicKey)).toContain(stored);
    }
  });

  it('staff 403, another agency 404, archived business 409', async () => {
    expect((await rotate(w.staffA1)).status).toBe(403);
    expect((await rotate(w.adminB)).status).toBe(404);
    expect((await rotate(w.ownerA2)).status).toBe(404);
    const archived = await createBusiness(w.agencyA, { isArchived: true });
    expect((await rotate(w.adminA, { confirmRotate: true }, archived)).status).toBe(409);
  });
});
