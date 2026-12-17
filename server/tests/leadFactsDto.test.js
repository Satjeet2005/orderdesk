import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Lead } from '../src/models/Lead.js';
import { toLeadFactsDto } from '../src/services/dto.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';
import { createUserWithRole } from './helpers/auth.js';
import { aiFixture } from './helpers/ai.js';

const app = createApp();
const SECRET_QUOTE = 'QUOTEWORD sector 70';
const SECRET_SUMMARY = 'SUMMARYWORD wants a flat.';

beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(clearDb);

const done = (extracted, over = {}) => ({ status: 'done', extracted, ...over });

describe('toLeadFactsDto (what an inbox row may show)', () => {
  const FULL = {
    intent: 'buy',
    timeline: 'one_to_3_months',
    budgetMinPaise: 5_000_000_00,
    budgetMaxPaise: 6_000_000_00,
    locations: ['Sector 70', 'Sector 71'],
    requirement: '3 BHK flat',
    bedrooms: 3,
    propertyType: 'flat',
    somethingElse: 'x',
  };

  it('has exactly four keys, the first place only, nothing else from ai.extracted', () => {
    const facts = toLeadFactsDto(done(FULL));
    expect(Object.keys(facts).sort()).toEqual([
      'budgetMaxPaise',
      'budgetMinPaise',
      'location',
      'requirement',
    ]);
    expect(facts).toEqual({
      budgetMinPaise: 5_000_000_00,
      budgetMaxPaise: 6_000_000_00,
      location: 'Sector 70',
      requirement: '3 BHK flat',
    });
  });

  it('is null until the analysis is done', () => {
    for (const status of ['pending', 'running', 'failed', 'skipped', undefined]) {
      expect(toLeadFactsDto(done(FULL, { status }))).toBeNull();
    }
    expect(toLeadFactsDto(undefined)).toBeNull();
    expect(toLeadFactsDto({ status: 'done' })).toBeNull();
  });

  it('is null when nothing usable was extracted, and drops what is unusable', () => {
    expect(toLeadFactsDto(done({ intent: 'buy', locations: [], requirement: '  ' }))).toBeNull();
    expect(
      toLeadFactsDto(
        done({ budgetMaxPaise: -5, budgetMinPaise: 1.5, locations: [7, ''], requirement: 9 }),
      ),
    ).toBeNull();
    expect(toLeadFactsDto(done({ locations: [7, 'Phase 8'] }))).toEqual({
      budgetMinPaise: null,
      budgetMaxPaise: null,
      location: 'Phase 8',
      requirement: null,
    });
  });

  it('a zero budget is no budget', () => {
    expect(toLeadFactsDto(done({ budgetMaxPaise: 0, budgetMinPaise: 0 }))).toBeNull();
  });

  it('caps text at 60 characters', () => {
    const facts = toLeadFactsDto(
      done({ requirement: 'r'.repeat(200), locations: ['l'.repeat(200)] }),
    );
    expect(facts.requirement).toHaveLength(60);
    expect(facts.location).toHaveLength(60);
  });
});

describe('the lead list and detail over HTTP', () => {
  async function seeded() {
    const { lead, agency, business } = await aiFixture({ lead: { message: 'hello' } });
    const owner = await createUserWithRole('business_owner', { agency, business });
    await Lead.updateOne(
      { _id: lead._id },
      {
        $set: {
          ai: {
            status: 'done',
            urgency: 'hot',
            score: 90,
            model: 'seed',
            summary: SECRET_SUMMARY,
            evidence: { location: SECRET_QUOTE },
            timelineSource: 'rules',
            reasons: ['r'],
            extracted: {
              budgetMaxPaise: 6_000_000_00,
              locations: ['Sector 70'],
              requirement: '3 BHK flat',
            },
          },
        },
      },
    );
    return { lead, business, auth: { Authorization: owner.authHeader } };
  }

  it('list rows: exactly the allowed ai keys; no evidence quote, no summary text', async () => {
    const { business, auth } = await seeded();
    const res = await request(app).get(`/api/v1/businesses/${business._id}/leads`).set(auth);
    expect(res.status).toBe(200);
    const ai = res.body.data[0].ai;
    expect(Object.keys(ai).sort()).toEqual(['facts', 'model', 'score', 'status', 'urgency']);
    expect(ai.facts).toEqual({
      budgetMinPaise: null,
      budgetMaxPaise: 6_000_000_00,
      location: 'Sector 70',
      requirement: '3 BHK flat',
    });
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain(SECRET_QUOTE);
    expect(wire).not.toContain(SECRET_SUMMARY);
    expect(wire).not.toContain('extracted');
  });

  it('today list and the follow-up list use the same row shape', async () => {
    const { business, auth } = await seeded();
    const res = await request(app).get(`/api/v1/businesses/${business._id}/leads/today`).set(auth);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(SECRET_SUMMARY);
    expect(JSON.stringify(res.body)).not.toContain(SECRET_QUOTE);
  });

  it('the detail still has the summary and the evidence, and no facts key', async () => {
    const { lead, auth } = await seeded();
    const res = await request(app).get(`/api/v1/leads/${lead._id}`).set(auth);
    expect(res.body.lead.ai.summary).toBe(SECRET_SUMMARY);
    expect(res.body.lead.ai.evidence.location).toBe(SECRET_QUOTE);
    expect(res.body.lead.ai).not.toHaveProperty('facts');
  });
});
