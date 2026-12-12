import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { Lead, DEMO_PHONE_PATTERN } from '../src/models/Lead.js';
import { Business } from '../src/models/Business.js';
import { User } from '../src/models/User.js';
import { LEAD_TRANSITIONS } from '../src/services/leadPipeline.js';
import { evaluateSpam } from '../src/services/spamRules.js';
import { runSeed } from '../scripts/seed.js';
import { generateLeads, seedScore, splitCounts } from '../scripts/seedLeads.js';
import {
  MESSAGES,
  TIMELINE_WORDS,
  UNIT_WORDS,
  WEEKDAY_WORDS,
  COURSE_WORDS,
  TREATMENT_WORDS,
  PLACE_NAMES,
  SECTOR_WORD,
  SPAM_MESSAGES,
  FICTIONAL_PROJECTS,
} from '../scripts/seedLeadText.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const DEVANAGARI = new RegExp('[\\u0900-\\u097F]');
const GURMUKHI = new RegExp('[\\u0A00-\\u0A7F]');
const NOT_LATIN = new RegExp('[^\\u0020-\\u024F₹]');
const NOW = new Date('2026-06-15T10:30:00.000Z');
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let leads;
let businesses;
let users;

beforeAll(async () => {
  await startDb();
  await clearDb();
  await runSeed({ now: NOW, leads: 1500, bcryptCost: 4 });
  leads = await Lead.find().sort({ createdAt: 1, _id: 1 }).lean();
  businesses = await Business.find().lean();
  users = await User.find().lean();
});
afterAll(stopDb);

const biz = (name) => businesses.find((b) => b.name === name);
const real = () => leads.filter((l) => !l.isSpam);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * q)];

describe('seeded leads: shape and split', () => {
  it('creates 1,500 leads split 900 / 330 / 270 across the three businesses', () => {
    expect(leads).toHaveLength(1500);
    const count = (name) =>
      leads.filter((l) => String(l.businessId) === String(biz(name)._id)).length;
    expect([
      count('Northstar Realty'),
      count('Brightsmile Dental'),
      count('Summit Coaching'),
    ]).toEqual([900, 330, 270]);
    expect(splitCounts(1500)).toEqual([900, 330, 270]);
    expect(splitCounts(7).reduce((a, b) => a + b, 0)).toBe(7);
  });

  it('spans 90 days and never creates a lead in the future or before its business existed', () => {
    for (const l of leads) {
      expect(l.createdAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
      expect(l.createdAt.getTime()).toBeGreaterThanOrEqual(NOW.getTime() - 90 * DAY);
      const b = businesses.find((x) => String(x._id) === String(l.businessId));
      expect(l.createdAt.getTime()).toBeGreaterThan(b.createdAt.getTime());
    }
    expect(leads[0].createdAt.getTime()).toBeLessThan(NOW.getTime() - 85 * DAY);
  });

  it('every lead is a demo lead with a phone from the non-dialable block, and the model accepted them all', () => {
    const phones = new Set();
    for (const l of leads) {
      expect(l.contact.isDemo).toBe(true);
      expect(l.contact.phone).toMatch(DEMO_PHONE_PATTERN);
      phones.add(l.contact.phone);
    }
    for (const b of businesses) expect(b.whatsappDisplayNumber).toMatch(DEMO_PHONE_PATTERN);
    for (const b of businesses) expect(phones.has(b.whatsappDisplayNumber)).toBe(false);
    // unique except duplicates, which reuse a number on purpose
    const dups = leads.filter((l) => l.duplicateOf);
    expect(phones.size).toBe(leads.length - dups.length);
  });

  it('about 4% are spam, flagged by a rule the spam engine agrees with, and never analysed', () => {
    const spam = leads.filter((l) => l.isSpam);
    expect(spam).toHaveLength(60);
    for (const l of spam) {
      expect(l.ai).toMatchObject({ status: 'skipped', isSpam: true, model: 'seed' });
      expect(l.spamReason).toBe(l.ai.spamReason);
      expect(l.language).toBeUndefined();
      expect(l.status).toBe('new');
      const textRule = SPAM_MESSAGES.find(([m]) => m === l.message);
      expect(textRule[1]).toBe(l.spamReason);
      if (['too_many_urls', 'only_urls', 'repeated_characters'].includes(l.spamReason)) {
        expect(evaluateSpam({ message: l.message, phoneValid: true, hasEmail: false })).toEqual({
          isSpam: true,
          reason: l.spamReason,
        });
      }
    }
  });

  it('some are possible duplicates: same phone and person, an earlier lead of the same business within 30 days', () => {
    const dups = leads.filter((l) => l.duplicateOf);
    expect(dups.length).toBeGreaterThanOrEqual(20);
    expect(dups.length).toBeLessThanOrEqual(75);
    const byId = new Map(leads.map((l) => [String(l._id), l]));
    for (const d of dups) {
      const o = byId.get(String(d.duplicateOf));
      expect(String(o.businessId)).toBe(String(d.businessId));
      expect(o.contact.phone).toBe(d.contact.phone);
      expect(o.contact.name).toBe(d.contact.name);
      expect(d.createdAt - o.createdAt).toBeGreaterThan(0);
      expect(d.createdAt - o.createdAt).toBeLessThan(30 * DAY);
      expect(d.isSpam).toBe(false);
    }
  });

  it('sources, attribution and consent look like real intake', () => {
    const by = (s) => leads.filter((l) => l.source === s).length;
    expect(by('web_form')).toBeGreaterThan(700);
    expect(by('meta_ads_sim')).toBeGreaterThan(250);
    expect(by('manual')).toBeGreaterThan(80);
    expect(by('csv_import')).toBeGreaterThan(50);
    for (const l of leads) {
      if (l.source === 'web_form') expect(l.consent).toMatchObject({ given: true, textVersion: 1 });
      if (l.source === 'meta_ads_sim') expect(l.externalId).toMatch(/^leadgen_seed_\d+$/);
      if (l.source === 'manual') expect(l.externalId).toBeUndefined();
    }
  });
});

describe('seeded leads: language mix', () => {
  it('about 45% Hinglish, 30% English, 15% Hindi, 10% Punjabi among non-spam leads', () => {
    const rs = real();
    const share = (lang) => rs.filter((l) => l.language === lang).length / rs.length;
    expect(Math.abs(share('hinglish') - 0.45)).toBeLessThan(0.03);
    expect(Math.abs(share('en') - 0.3)).toBeLessThan(0.03);
    expect(Math.abs(share('hi') - 0.15)).toBeLessThan(0.03);
    expect(Math.abs(share('pa') - 0.1)).toBeLessThan(0.03);
  });

  it('Hindi leads are written in Devanagari and Punjabi leads in Gurmukhi, English and Hinglish in Latin', () => {
    for (const l of real()) {
      const body = l.message.replace(/BHK|JEE/g, '');
      if (l.language === 'hi') expect(DEVANAGARI.test(body)).toBe(true);
      if (l.language === 'pa') expect(GURMUKHI.test(body)).toBe(true);
      if (l.language === 'en' || l.language === 'hinglish')
        expect(NOT_LATIN.test(body)).toBe(false);
    }
  });
});

describe('seeded leads: histories obey the transition table', () => {
  it('starts at new, only takes allowed moves, in time order, with a consistent version', () => {
    const owners = new Set(
      users.filter((u) => u.role !== 'business_staff').map((u) => String(u._id)),
    );
    for (const l of leads) {
      const h = l.statusHistory;
      expect(h[0]).toMatchObject({ status: 'new', by: null });
      expect(h[0].at.getTime()).toBe(l.createdAt.getTime());
      for (let i = 1; i < h.length; i++) {
        const allowed = LEAD_TRANSITIONS[h[i - 1].status]?.[h[i].status];
        expect(allowed, `${h[i - 1].status} -> ${h[i].status}`).toBeDefined();
        expect(h[i].at.getTime()).toBeGreaterThan(h[i - 1].at.getTime());
        expect(h[i].at.getTime()).toBeLessThanOrEqual(NOW.getTime());
        if (h[i - 1].status === 'lost') expect(owners.has(String(h[i].by))).toBe(true);
        if (h[i].status === 'lost') expect(h[i].lostReason).toBeTruthy();
        else expect(h[i].lostReason).toBeUndefined();
        if (h[i].status === 'won') expect(Number.isInteger(h[i].wonValuePaise)).toBe(true);
        else expect(h[i].wonValuePaise).toBeUndefined();
      }
      expect(l.status).toBe(h.at(-1).status);
      expect(l.version).toBe(h.length - 1);
      if (l.status === 'won') expect(l.wonValuePaise).toBe(h.at(-1).wonValuePaise);
      else expect(l.wonValuePaise).toBeUndefined();
    }
  });

  it('covers every status, and some reopened leads', () => {
    const statuses = new Set(leads.map((l) => l.status));
    for (const s of ['new', 'contacted', 'qualified', 'visit', 'negotiation', 'won', 'lost'])
      expect(statuses.has(s)).toBe(true);
    const reopened = leads.filter((l) =>
      l.statusHistory.some((h, i) => i > 0 && l.statusHistory[i - 1].status === 'lost'),
    );
    expect(reopened.length).toBeGreaterThan(0);
  });
});

describe('seeded leads: firstResponseAt and response times', () => {
  it('equals the earliest call log or the first move out of new that is not lost, else null', () => {
    for (const l of leads) {
      const times = l.notes.filter((n) => n.type === 'call').map((n) => n.at.getTime());
      const first = l.statusHistory[1];
      if (first && first.status !== 'lost') times.push(first.at.getTime());
      if (times.length === 0) expect(l.firstResponseAt).toBeNull();
      else expect(l.firstResponseAt.getTime()).toBe(Math.min(...times));
    }
  });

  it('notes and activity are never before the lead, never in the future, and in order', () => {
    for (const l of leads) {
      for (const n of l.notes) {
        expect(n.at.getTime()).toBeGreaterThanOrEqual(l.createdAt.getTime());
        expect(n.at.getTime()).toBeLessThanOrEqual(NOW.getTime());
      }
      for (const a of l.activity) expect(a.at.getTime()).toBeLessThanOrEqual(NOW.getTime());
      expect(l.updatedAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
  });

  it('median first response is tens of minutes, with a long tail', () => {
    const delays = real()
      .filter((l) => l.firstResponseAt)
      .map((l) => (l.firstResponseAt - l.createdAt) / MIN);
    expect(delays.length).toBeGreaterThan(1000);
    expect(median(delays)).toBeGreaterThan(10);
    expect(median(delays)).toBeLessThan(90);
    expect(quantile(delays, 0.9)).toBeGreaterThan(8 * 60);
  });

  it('the newest leads mostly await a first reply, and a few old ones were neglected', () => {
    const fresh = real().filter((l) => NOW - l.createdAt < 4 * HOUR);
    expect(fresh.length).toBeGreaterThan(5);
    expect(fresh.filter((l) => !l.firstResponseAt).length / fresh.length).toBeGreaterThan(0.55);
    const neglected = real().filter(
      (l) => NOW - l.createdAt > 3 * DAY && !l.firstResponseAt && l.status === 'new',
    );
    expect(neglected.length).toBeGreaterThan(0);
    expect(neglected.length).toBeLessThan(60);
  });
});

describe('seeded leads: team activity', () => {
  it('has follow-ups due and upcoming, only on open leads, set before they are due', () => {
    const withFollowUp = leads.filter((l) => l.nextFollowUpAt);
    expect(withFollowUp.filter((l) => l.nextFollowUpAt <= NOW).length).toBeGreaterThan(10);
    expect(withFollowUp.filter((l) => l.nextFollowUpAt > NOW).length).toBeGreaterThan(10);
    for (const l of withFollowUp) {
      expect(['contacted', 'qualified', 'visit', 'negotiation']).toContain(l.status);
      const set = l.activity.filter((a) => a.type === 'follow_up_set').at(-1);
      expect(set.at.getTime()).toBeLessThan(l.nextFollowUpAt.getTime());
    }
  });

  it('assigns leads to the staff member (Northstar only) and to owners, with notes and call logs', () => {
    const staff = users.find((u) => u.role === 'business_staff');
    const assignedToStaff = leads.filter((l) => String(l.assignedTo) === String(staff._id));
    expect(assignedToStaff.length).toBeGreaterThan(300);
    for (const l of assignedToStaff)
      expect(String(l.businessId)).toBe(String(biz('Northstar Realty')._id));
    for (const l of leads) {
      if (!l.assignedTo) continue;
      const u = users.find((x) => String(x._id) === String(l.assignedTo));
      expect(String(u.businessId)).toBe(String(l.businessId));
    }
    expect(leads.filter((l) => l.notes.some((n) => n.type === 'call')).length).toBeGreaterThan(300);
    expect(leads.filter((l) => l.notes.some((n) => n.type === 'note')).length).toBeGreaterThan(200);
  });
});

describe('seeded leads: analysis fields are marked as seed data and agree with the message', () => {
  it('marks every analysis model "seed", with a plain English template summary that never mentions an AI', () => {
    for (const l of real()) {
      expect(l.ai).toMatchObject({
        status: 'done',
        model: 'seed',
        promptVersion: 'seed-v1',
        isSpam: false,
      });
      expect(l.ai.summary.length).toBeLessThanOrEqual(240);
      expect(l.ai.summary).not.toMatch(/gemini|google|\bai\b|model/i);
      expect(l.ai.summary).toMatch(/^[A-Z].*\.$/);
    }
  });

  it('score, urgency and reasons follow the documented function', () => {
    expect(
      seedScore({ timeline: 'unknown', hasBudget: false, hasLocation: false, callback: false }),
    ).toMatchObject({ score: 30, urgency: 'cold' });
    expect(
      seedScore({ timeline: 'immediate', hasBudget: true, hasLocation: true, callback: true }),
    ).toMatchObject({ score: 90, urgency: 'hot' });
    expect(
      seedScore({
        timeline: 'within_3_months',
        hasBudget: true,
        hasLocation: false,
        callback: false,
      }),
    ).toMatchObject({ score: 60, urgency: 'warm' });
    const urgencies = new Set();
    for (const l of real()) {
      const x = l.ai.extracted;
      const expected = seedScore({
        timeline: x.timeline,
        hasBudget: x.budgetMaxPaise != null,
        hasLocation: x.locations.length > 0,
        callback: l.ai.reasons.includes('Asks for a call or a visit'),
      });
      expect(l.ai.score).toBe(expected.score);
      expect(l.ai.urgency).toBe(expected.urgency);
      urgencies.add(l.ai.urgency);
    }
    expect([...urgencies].sort()).toEqual(['cold', 'hot', 'warm']);
  });

  it('extracted facts are exactly the facts stated in the message', () => {
    const lakhRe = (lang) =>
      new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${UNIT_WORDS[lang].lakh}|${UNIT_WORDS[lang].crore})`, 'g');
    for (const l of real().filter((x) => !x.duplicateOf)) {
      const x = l.ai.extracted;
      const lang = l.language;
      const text = l.message;
      // budget
      if (x.budgetMaxPaise != null) {
        if (text.includes('₹')) {
          expect(Number(text.match(/₹(\d+)/)[1]) * 100).toBe(x.budgetMaxPaise);
        } else {
          const found = [...text.matchAll(lakhRe(lang))].map(
            (m) =>
              Math.round(Number(m[1]) * (m[2] === UNIT_WORDS[lang].crore ? 100 : 1)) * 10_000_000,
          );
          expect(found.at(-1)).toBe(x.budgetMaxPaise);
          if (x.budgetMinPaise != null)
            expect(Number(text.match(/(\d+)-\d+/)[1]) * 10_000_000).toBe(x.budgetMinPaise);
        }
      } else {
        expect(text).not.toMatch(/₹|\d\s*(lakh|crore|लाख|करोड़|ਲੱਖ|ਕਰੋੜ)/);
      }
      // timeline
      if (x.timeline !== 'unknown' && l.statusHistory) {
        const word = TIMELINE_WORDS[x.timeline]?.[lang];
        if (word && !x.preferredDate) expect(text).toContain(word);
      }
      for (const [t, words] of Object.entries(TIMELINE_WORDS)) {
        if (text.includes(words[lang])) expect(x.timeline).toBe(t);
      }
      // bedrooms, property, area
      const bhk = text.match(/(\d) BHK/);
      if (x.bedrooms != null) expect(Number(bhk[1])).toBe(x.bedrooms);
      else if (!/Ardent|Silverleaf|Juniper|Tamarind|Cobalt/.test(text)) expect(bhk).toBeNull();
      for (const area of x.locations) {
        const label = area.startsWith('Sector ')
          ? `${SECTOR_WORD[lang]} ${area.slice(7)}`
          : PLACE_NAMES[area][lang];
        expect(text).toContain(label);
      }
      if (
        x.locations.length === 0 &&
        l.ai.extracted.requirement &&
        /BHK|plot|flat/.test(l.ai.extracted.requirement) === false
      ) {
        // clinics and coaching name no area
      }
      // clinic
      if (x.treatment) expect(text).toContain(TREATMENT_WORDS[x.treatment][lang]);
      if (x.preferredDate) {
        const day = new Date(`${x.preferredDate}T00:00:00Z`).getUTCDay();
        expect(text).toContain(WEEKDAY_WORDS[lang][day]);
        const gap = new Date(`${x.preferredDate}T00:00:00Z`) - l.createdAt;
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThanOrEqual(8 * DAY);
      } else if (x.treatment) {
        for (const w of WEEKDAY_WORDS[lang]) expect(text).not.toContain(w);
      }
      // coaching
      if (x.course) expect(text).toContain(COURSE_WORDS[x.course][lang]);
      if (x.studentClass != null) expect(text).toContain(String(x.studentClass));
    }
  });

  it('real-estate projects are only the fictional ones listed in the data file', () => {
    const named = real()
      .map(
        (l) =>
          l.message.match(
            /Ardent Meadows|Silverleaf Terraces|Juniper Walk|Tamarind Park|Cobalt Square/,
          )?.[0],
      )
      .filter(Boolean);
    expect(named.length).toBeGreaterThan(10);
    for (const p of named) expect(FICTIONAL_PROJECTS).toContain(p);
  });
});

// Source without comments, so a comment that says "no Math.random" does not trip the check.
const code = (f) =>
  readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/ .*$/gm, '');

describe('seed data file and generator hygiene', () => {
  it('every message template uses exactly the placeholders it declares, in all four languages', () => {
    for (const [vertical, byLang] of Object.entries(MESSAGES)) {
      expect(Object.keys(byLang).sort()).toEqual(['en', 'hi', 'hinglish', 'pa']);
      const counts = Object.values(byLang).map((t) => t.length);
      expect(new Set(counts).size).toBe(1); // same number of templates per language
      for (const [lang, templates] of Object.entries(byLang)) {
        templates.forEach((t, i) => {
          const used = new Set([...t.text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
          expect([...used].sort(), `${vertical}/${lang}/${i}`).toEqual([...t.uses].sort());
          expect(t.intent).toBe(byLang.en[i].intent);
          expect(t.uses.slice().sort()).toEqual(byLang.en[i].uses.slice().sort());
        });
      }
    }
  });

  it('the seed sources contain no Math.random, crypto or wall-clock reads', () => {
    for (const f of ['seed.js', 'seedLeads.js', 'seedLeadText.js', 'seedRng.js', 'seedData.js']) {
      const src = code(f);
      expect(src, f).not.toMatch(
        /Math\.random|from 'node:crypto'|from 'crypto'|randomUUID|randomBytes/,
      );
    }
    expect(code('seedLeads.js')).not.toMatch(/Date\.now\(|new Date\(\)/);
  });
});

describe('seeded leads: determinism', () => {
  const tenants = () => {
    const agency = { _id: leads[0].agencyId };
    return { agency, businesses, users };
  };

  it('the same now gives identical leads, ids and timestamps; a different now does not', () => {
    const a = generateLeads({ now: NOW, tenants: tenants() });
    const b = generateLeads({ now: NOW, tenants: tenants() });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = generateLeads({ now: new Date(NOW.getTime() + DAY), tenants: tenants() });
    expect(JSON.stringify(c)).not.toBe(JSON.stringify(a));
    // what is stored is what was generated
    const stored = new Set(leads.map((l) => String(l._id)));
    for (const d of a) expect(stored.has(String(d._id))).toBe(true);
  });

  it('re-seeding the database with the same now reproduces the same stored leads', async () => {
    const before = JSON.stringify(await Lead.find().sort({ _id: 1 }).lean());
    await runSeed({ now: NOW, leads: 1500, bcryptCost: 4, reset: true, yes: true });
    const after = JSON.stringify(await Lead.find().sort({ _id: 1 }).lean());
    expect(after).toBe(before);
  });
});
