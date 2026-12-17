import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { Job } from '../src/models/Job.js';
import { Lead } from '../src/models/Lead.js';
import { createLead } from '../src/services/leadIntake.js';
import { scheduleTriage } from '../src/services/ai/triageScheduling.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { aiConfig, aiFixture } from './helpers/ai.js';

const stored = (lead) => Lead.findById(lead._id).lean();
const jobs = () => Job.find().lean();

beforeAll(async () => {
  await startDb();
  await Promise.all([Lead.init(), Job.init()]);
});
afterAll(stopDb);
beforeEach(clearDb);

describe('scheduleTriage (right after a lead is saved)', () => {
  it('queues one job with the origin of the source: a form is public, a manual lead is auth', async () => {
    const form = await aiFixture();
    const manual = await aiFixture({ lead: { source: 'manual', consent: undefined } });
    expect(await scheduleTriage(form.lead, { config: aiConfig() })).toEqual({ scheduled: true });
    expect(await scheduleTriage(manual.lead, { config: aiConfig() })).toEqual({ scheduled: true });
    const all = await jobs();
    expect(all).toHaveLength(2);
    const origin = (lead) => all.find((j) => j.payload.leadId === String(lead._id)).payload.origin;
    expect(origin(form.lead)).toBe('public');
    expect(origin(manual.lead)).toBe('auth');
    expect(all.every((j) => j.type === 'triage_lead')).toBe(true);
  });

  it('queues the job as due at the injected clock, not the wall clock', async () => {
    const { lead } = await aiFixture();
    const at = new Date('2031-05-06T07:08:09.000Z');
    await scheduleTriage(lead, { config: aiConfig(), now: at });
    expect((await jobs())[0].runAt).toEqual(at);
  });

  it('a simulated Meta ad lead is public (it is not a signed-in person), like a web form', async () => {
    const { lead } = await aiFixture({ lead: { source: 'meta_ads_sim', consent: undefined } });
    await scheduleTriage(lead, { config: aiConfig() });
    expect((await jobs())[0].payload.origin).toBe('public');
  });

  it('is idempotent: scheduling the same lead twice leaves one live job', async () => {
    const { lead } = await aiFixture();
    await scheduleTriage(lead, { config: aiConfig() });
    await scheduleTriage(lead, { config: aiConfig() });
    expect(await Job.countDocuments()).toBe(1);
  });

  it('without a key: lead is skipped with not_configured, no job', async () => {
    const { lead } = await aiFixture();
    const r = await scheduleTriage(lead, { config: aiConfig({ GEMINI_API_KEY: undefined }) });
    expect(r).toEqual({ scheduled: false, code: 'not_configured' });
    expect((await stored(lead)).ai).toMatchObject({ status: 'skipped', error: 'not_configured' });
    expect(await Job.countDocuments()).toBe(0);
  });

  it('free tier, ordinary agency: skipped with ai_not_enabled, no job; paid tier schedules it', async () => {
    const { lead } = await aiFixture({ agency: {} });
    const r = await scheduleTriage(lead, { config: aiConfig() });
    expect(r).toEqual({ scheduled: false, code: 'ai_not_enabled' });
    expect((await stored(lead)).ai).toMatchObject({ status: 'skipped', error: 'ai_not_enabled' });
    expect(await Job.countDocuments()).toBe(0);
    const paid = await aiFixture({ agency: {} });
    expect(await scheduleTriage(paid.lead, { config: aiConfig({ GEMINI_TIER: 'paid' }) })).toEqual({
      scheduled: true,
    });
  });

  it('a failure while scheduling never throws and leaves the lead pending for the sweeper', async () => {
    const { lead } = await aiFixture();
    const spy = vi.spyOn(Job, 'findOneAndUpdate').mockRejectedValue(new Error('db down'));
    const spy2 = vi.spyOn(Job, 'create').mockRejectedValue(new Error('db down'));
    const spy3 = vi.spyOn(Job, 'updateOne').mockRejectedValue(new Error('db down'));
    try {
      const r = await scheduleTriage(lead, { config: aiConfig() });
      expect(r).toEqual({ scheduled: false, code: 'schedule_failed' });
    } finally {
      spy.mockRestore();
      spy2.mockRestore();
      spy3.mockRestore();
    }
    expect((await stored(lead)).ai.status).toBe('pending');
  });
});

describe('createLead (the single door) and triage', () => {
  it('with no GEMINI_API_KEY in the test env the lead is saved as skipped/not_configured and no job exists', async () => {
    const { agency, business } = await aiFixture();
    const { lead } = await createLead({
      scope: { agencyId: agency._id, businessId: business._id },
      source: 'web_form',
      externalId: 'k-1',
      contact: { name: 'Asha Rao', phone: '98765 43211' },
      message: 'Need a 2 BHK in Sector 70, budget 60 lakh',
      consent: { given: true, textVersion: 1 },
    });
    expect(lead.ai).toMatchObject({ status: 'skipped', error: 'not_configured' });
    expect((await stored(lead)).ai).toMatchObject({ status: 'skipped', error: 'not_configured' });
    expect(await Job.countDocuments()).toBe(0);
  });

  it('a rule-spam lead never gets AI and never a job', async () => {
    const { agency, business } = await aiFixture();
    const { lead } = await createLead({
      scope: { agencyId: agency._id, businessId: business._id },
      source: 'web_form',
      externalId: 'k-2',
      contact: { name: 'Bot', phone: '98765 43212' },
      message: 'hello',
      honeypotFilled: true,
      consent: { given: true, textVersion: 1 },
    });
    expect(lead.ai.status).not.toBe('pending');
    expect(await Job.countDocuments()).toBe(0);
  });
});
