import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

// A server that HAS a key and the free tier: the only way to reach the 202 path through HTTP.
vi.mock('../src/config/env.js', async (importOriginal) => {
  const m = await importOriginal();
  return {
    ...m,
    env: Object.freeze({ ...m.env, GEMINI_API_KEY: 'test-key-not-real', GEMINI_TIER: 'free' }),
  };
});

import request from 'supertest';
import { createApp } from '../src/app.js';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { createLead } from '../src/services/leadIntake.js';
import { rerunTriage } from '../src/services/ai/triageRerun.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { aiConfig, aiFixture } from './helpers/ai.js';

const app = createApp();
const post = (lead, token) =>
  request(app).post(`/api/v1/leads/${lead._id}/triage`).set('Authorization', `Bearer ${token}`);

async function world(agencyOver = { isDemo: true }) {
  const { agency, business, lead } = await aiFixture({ agency: agencyOver });
  const owner = await createUserWithRole('business_owner', { agency, business });
  const staff = await createUserWithRole('business_staff', { agency, business });
  await Lead.updateOne({ _id: lead._id }, { $set: { 'ai.status': 'done' } });
  return { agency, business, lead, owner, staff };
}

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

describe('POST /leads/:id/triage (Re-run)', () => {
  it('an owner re-runs: state goes back to pending and exactly one auth job is queued', async () => {
    const { lead, owner } = await world();
    const res = await post(lead, owner.token);
    expect(res.status).toBe(202);
    const job = await Job.find().lean();
    expect(job).toHaveLength(1);
    expect(job[0].payload).toMatchObject({ leadId: String(lead._id), origin: 'auth' });
    expect((await Lead.findById(lead._id).lean()).ai.status).toBe('pending');
  });

  it('pressing it twice still leaves one live job', async () => {
    const { lead, owner } = await world();
    await post(lead, owner.token);
    await post(lead, owner.token);
    expect(await Job.countDocuments()).toBe(1);
  });

  it('staff are refused (403) and nothing changes', async () => {
    const { lead, staff } = await world();
    const res = await post(lead, staff.token);
    expect(res.status).toBe(403);
    expect(await Job.countDocuments()).toBe(0);
    expect((await Lead.findById(lead._id).lean()).ai.status).toBe('done');
  });

  it('an ordinary agency on the free tier gets 403 AI_NOT_ENABLED and no job', async () => {
    const { lead, owner } = await world({});
    const res = await post(lead, owner.token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('AI_NOT_ENABLED');
    expect(await Job.countDocuments()).toBe(0);
  });

  it('another tenant gets 404, not 403', async () => {
    const { lead } = await world();
    const other = await createUserWithRole('business_owner');
    expect((await post(lead, other.token)).status).toBe(404);
  });

  it('re-run queues the job as due at the injected clock, not the wall clock', async () => {
    const { lead, owner } = await world();
    const at = new Date('2031-05-06T07:08:09.000Z');
    await Lead.updateOne({ _id: lead._id }, { $set: { 'ai.status': 'done' } });
    await rerunTriage(owner.user, String(lead._id), { config: aiConfig(), now: at });
    expect((await Job.findOne().lean()).runAt).toEqual(at);
  });

  it('with no key the service says AI_NOT_CONFIGURED (503) and queues nothing', async () => {
    const { lead, owner } = await world();
    await expect(
      rerunTriage(owner.user, String(lead._id), {
        config: aiConfig({ GEMINI_API_KEY: undefined }),
      }),
    ).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED', status: 503 });
    expect(await Job.countDocuments()).toBe(0);
  });
});

describe('intake with a configured server', () => {
  it('a public form lead gets one public-origin job; its state is pending', async () => {
    const { agency, business } = await aiFixture();
    const { lead } = await createLead({
      scope: { agencyId: agency._id, businessId: business._id },
      source: 'web_form',
      externalId: 'r-1',
      contact: { name: 'Asha Rao', phone: '98765 43213' },
      message: 'Need a 2 BHK in Sector 70, budget 60 lakh',
      consent: { given: true, textVersion: 1 },
    });
    expect(lead.ai.status).toBe('pending');
    const jobs = await Job.find().lean();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toMatchObject({ leadId: String(lead._id), origin: 'public' });
  });

  it('intake queues the job as due at the clock it was given, not the wall clock', async () => {
    const { agency, business } = await aiFixture();
    const at = new Date('2031-05-06T07:08:09.000Z');
    await createLead({
      scope: { agencyId: agency._id, businessId: business._id },
      source: 'web_form',
      externalId: 'r-clock',
      contact: { name: 'Asha Rao', phone: '98765 43215' },
      message: 'Need a 2 BHK in Sector 70, budget 60 lakh',
      consent: { given: true, textVersion: 1 },
      now: at,
    });
    expect((await Job.findOne().lean()).runAt).toEqual(at);
  });

  it('an ordinary agency lead is skipped (ai_not_enabled) and has no job', async () => {
    const { agency, business } = await aiFixture({ agency: {} });
    const { lead } = await createLead({
      scope: { agencyId: agency._id, businessId: business._id },
      source: 'web_form',
      externalId: 'r-2',
      contact: { name: 'Asha Rao', phone: '98765 43214' },
      message: 'Need a 2 BHK in Sector 70, budget 60 lakh',
      consent: { given: true, textVersion: 1 },
    });
    expect(lead.ai).toMatchObject({ status: 'skipped', error: 'ai_not_enabled' });
    expect(await Job.countDocuments()).toBe(0);
  });
});
