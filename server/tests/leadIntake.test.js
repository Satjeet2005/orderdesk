import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import pino from 'pino';
import { Writable } from 'node:stream';
import { Lead } from '../src/models/Lead.js';
import { createLead } from '../src/services/leadIntake.js';
import { REDACT_PATHS } from '../src/utils/logger.js';
import { startDb, stopDb, clearDb } from './helpers/db.js';

const scope = {
  agencyId: new mongoose.Types.ObjectId(),
  businessId: new mongoose.Types.ObjectId(),
};
const NOW = new Date('2026-03-10T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const form = (over = {}) => ({
  scope,
  now: NOW,
  source: 'web_form',
  externalId: 'key-0001',
  contact: { name: 'Asha Rao', phone: '98765 43210' },
  message: 'Need a 2 BHK in Sector 70',
  consent: { given: true, textVersion: 1 },
  ...over,
});

beforeAll(async () => {
  await startDb();
  await Lead.init();
});
afterAll(stopDb);
beforeEach(clearDb);

describe('createLead: normalisation', () => {
  it('normalises the phone, lowercases the email and records history, consent and defaults', async () => {
    const { lead, created } = await createLead(
      form({
        contact: { name: '  Asha Rao ', phone: '098765-43210', email: ' Asha@Example.COM ' },
      }),
    );
    expect(created).toBe(true);
    expect(lead.contact).toMatchObject({
      name: 'Asha Rao',
      phone: '+919876543210',
      email: 'asha@example.com',
      isDemo: false,
    });
    expect(lead.contact.phoneRaw).toBeUndefined();
    expect(lead).toMatchObject({ status: 'new', version: 0, isSpam: false });
    expect(lead.statusHistory.map((h) => [h.status, h.by])).toEqual([['new', null]]);
    expect(lead.consent).toMatchObject({ given: true, textVersion: 1 });
    expect(lead.consent.at).toEqual(NOW);
    expect(lead.createdAt).toEqual(NOW);
    // No GEMINI_API_KEY in the test env: the lead says so plainly instead of waiting forever.
    expect(lead.ai).toMatchObject({ status: 'skipped', error: 'not_configured' });
    expect(String(lead.agencyId)).toBe(String(scope.agencyId));
  });

  it('scope comes from the caller: a business or agency id inside the input is ignored', async () => {
    const other = new mongoose.Types.ObjectId();
    const { lead } = await createLead(form({ businessId: other, agencyId: other }));
    expect(String(lead.businessId)).toBe(String(scope.businessId));
  });

  it('keeps a typed-but-invalid phone as phoneRaw when there is an email, without marking spam', async () => {
    const { lead } = await createLead(
      form({ contact: { name: 'A', phone: '12-34', email: 'a@example.com' } }),
    );
    expect(lead.contact.phone).toBeUndefined();
    expect(lead.contact.phoneRaw).toBe('12-34');
    expect(lead.isSpam).toBe(false);
  });

  it('rejects a missing name, a bad email and an over-long message, without echoing values', async () => {
    for (const bad of [
      form({ externalId: 'k-a', contact: { name: '', phone: '9876543210' } }),
      form({
        externalId: 'k-b',
        contact: { name: 'A', phone: '9876543210', email: 'not-an-email' },
      }),
      form({ externalId: 'k-c', message: 'secret-text '.repeat(300) }),
      form({ externalId: 'k-d', consent: undefined }),
    ]) {
      const err = await createLead(bad).catch((e) => e);
      expect(err.code).toBe('VALIDATION_ERROR');
      const text = JSON.stringify([err.message, err.details]);
      expect(text).not.toMatch(/secret-text|not-an-email|9876543210/);
    }
    expect(await Lead.countDocuments()).toBe(0);
  });

  it('rejects an unknown source', async () => {
    await expect(createLead(form({ source: 'fax' }))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('createLead: attribution', () => {
  it('stores bounded attribution fields', async () => {
    const { lead } = await createLead(
      form({
        attribution: {
          pageUrl: 'https://clinic.example/landing?x=1',
          utmSource: 'google',
          utmMedium: 'cpc',
          utmCampaign: 'spring-offer',
          referrerHost: 'clinic.example',
        },
      }),
    );
    expect(lead.attribution.toObject()).toEqual({
      pageUrl: 'https://clinic.example/landing?x=1',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'spring-offer',
      referrerHost: 'clinic.example',
    });
  });

  it('cuts over-long values instead of rejecting the lead, and drops non-http page URLs', async () => {
    const { lead } = await createLead(
      form({
        attribution: {
          pageUrl: `https://a.example/${'x'.repeat(900)}`,
          utmCampaign: 'c'.repeat(400),
        },
      }),
    );
    expect(lead.attribution.pageUrl).toHaveLength(500);
    expect(lead.attribution.utmCampaign).toHaveLength(100);

    const js = await createLead(
      form({
        externalId: 'key-0002',
        attribution: { pageUrl: 'javascript:alert(1)', utmSource: 'x' },
      }),
    );
    expect(js.lead.attribution.pageUrl).toBeUndefined();
    expect(js.lead.attribution.utmSource).toBe('x');
  });

  it('stores no attribution object when nothing useful was sent', async () => {
    const { lead } = await createLead(form({ attribution: { pageUrl: 'ftp://x', utmSource: '' } }));
    expect(lead.attribution).toBeUndefined();
  });
});

describe('createLead: spam', () => {
  it.each([
    ['honeypotFilled', { honeypotFilled: true }, 'honeypot'],
    ['tooFast', { tooFast: true }, 'too_fast'],
    ['too many URLs', { message: 'a.com b.com c.com' }, 'too_many_urls'],
    ['invalid phone, no email', { contact: { name: 'A', phone: '123' } }, 'invalid_phone'],
  ])('%s is kept, hidden, and skipped by AI', async (_l, over, reason) => {
    const { lead, created } = await createLead(form(over));
    expect(created).toBe(true);
    expect(lead).toMatchObject({ isSpam: true, spamReason: reason });
    expect(lead.ai.toObject()).toMatchObject({
      status: 'skipped',
      isSpam: true,
      spamReason: reason,
    });
  });

  it('a spam lead with no valid phone and no email is still stored (raw phone kept)', async () => {
    const { lead } = await createLead(form({ contact: { name: 'A', phone: '123' } }));
    expect(lead.contact.phoneRaw).toBe('123');
  });
});

describe('createLead: idempotency', () => {
  it('a replay returns the same lead with created:false', async () => {
    const first = await createLead(form());
    const again = await createLead(form({ message: 'a different body' }));
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(String(again.lead._id)).toBe(String(first.lead._id));
    expect(again.lead.message).toBe('Need a 2 BHK in Sector 70'); // the original, not the replay's body
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('5 parallel submissions with the same key create exactly one lead', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => createLead(form())));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => String(r.lead._id))).size).toBe(1);
    expect(await Lead.countDocuments()).toBe(1);
  });

  it('repeat the race 10 times (different keys) without ever creating two leads for one key', async () => {
    for (let i = 0; i < 10; i++) {
      const key = `race-${i}`;
      await Promise.all(Array.from({ length: 5 }, () => createLead(form({ externalId: key }))));
      expect(await Lead.countDocuments({ externalId: key })).toBe(1);
    }
  });

  it('the same key in another business or source is a different lead', async () => {
    await createLead(form());
    const otherBusiness = await createLead(
      form({ scope: { ...scope, businessId: new mongoose.Types.ObjectId() } }),
    );
    const otherSource = await createLead(form({ source: 'csv_import', consent: undefined }));
    expect(otherBusiness.created).toBe(true);
    expect(otherSource.created).toBe(true);
  });

  it('leads without a key are never deduplicated by key', async () => {
    await createLead(form({ externalId: undefined, source: 'manual', consent: undefined }));
    const second = await createLead(
      form({
        externalId: undefined,
        source: 'manual',
        consent: undefined,
        contact: { name: 'B', phone: '9123456780' },
      }),
    );
    expect(second.created).toBe(true);
    expect(await Lead.countDocuments()).toBe(2);
  });
});

describe('createLead: duplicates (same phone, same business, 30 days)', () => {
  const at = (days) => new Date(NOW.getTime() - days * DAY);
  const make = (key, now, over = {}) => createLead(form({ externalId: key, now, ...over }));

  it('links to the NEWEST earlier lead and never merges', async () => {
    const old = await make('a', at(20));
    const newer = await make('b', at(5));
    const third = await make('c', NOW);
    expect(old.lead.duplicateOf).toBeNull();
    expect(String(newer.lead.duplicateOf)).toBe(String(old.lead._id));
    expect(String(third.lead.duplicateOf)).toBe(String(newer.lead._id));
    expect(await Lead.countDocuments()).toBe(3);
  });

  it('the window is 30 days: day 30 still counts, day 31 does not', async () => {
    const old = await make('a', at(30));
    expect(String((await make('b', NOW)).lead.duplicateOf)).toBe(String(old.lead._id));
    await clearDb();
    await make('a', at(31));
    expect((await make('b', NOW)).lead.duplicateOf).toBeNull();
  });

  it('only matches inside the same business', async () => {
    await make('a', at(1));
    const other = await make('a', NOW, {
      scope: { ...scope, businessId: new mongoose.Types.ObjectId() },
    });
    expect(other.lead.duplicateOf).toBeNull();
  });

  it('matches across formats of the same number, not across different numbers', async () => {
    await make('a', at(1), { contact: { name: 'A', phone: '+91 98765 43210' } });
    expect(
      (await make('b', NOW, { contact: { name: 'B', phone: '09876543210' } })).lead.duplicateOf,
    ).not.toBeNull();
    expect(
      (await make('c', NOW, { contact: { name: 'C', phone: '9876543211' } })).lead.duplicateOf,
    ).toBeNull();
  });

  it('a lead with no valid phone is never a duplicate', async () => {
    await make('a', at(1), { contact: { name: 'A', phone: '123', email: 'a@example.com' } });
    const second = await make('b', NOW, {
      contact: { name: 'A', phone: '123', email: 'a@example.com' },
    });
    expect(second.lead.duplicateOf).toBeNull();
  });

  it('a replay does not turn the original into a duplicate of itself', async () => {
    const first = await make('a', NOW);
    const replay = await make('a', NOW);
    expect(replay.created).toBe(false);
    expect(replay.lead.duplicateOf).toBeNull();
    expect(String(replay.lead._id)).toBe(String(first.lead._id));
  });
});

describe('personal data and logs', () => {
  const capture = () => {
    const lines = [];
    const sink = new Writable({
      write(chunk, _e, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    return { lines, log: pino({ level: 'trace', redact: REDACT_PATHS }, sink) };
  };

  it('redacts contact, lead, body and phone/email fields wherever they appear in a log object', () => {
    const { lines, log } = capture();
    const secret = { name: 'Zed Zebra', phone: '+919876543210', email: 'zed@example.com' };
    log.info({ contact: secret }, 'a');
    log.info({ lead: { contact: secret, message: 'private words' } }, 'b');
    log.info({ req: { body: { contact: secret, message: 'private words' } } }, 'c');
    log.info({ body: { message: 'private words' } }, 'd');
    log.info({ phone: secret.phone, email: secret.email }, 'e');
    log.info({ data: { phone: secret.phone, email: secret.email } }, 'f');
    const all = lines.join('');
    for (const value of ['Zed Zebra', '9876543210', 'zed@example.com', 'private words']) {
      expect(all).not.toContain(value);
    }
  });

  it('still logs error messages (redaction must not hide operational errors)', () => {
    const { lines, log } = capture();
    log.error({ err: new Error('connection refused') }, 'failed');
    expect(lines.join('')).toContain('connection refused');
  });
});

describe('createLead: the fictional demo number block', () => {
  const demoNumber = '+91 00000 12345';
  it('only the simulated Meta source may use it; it makes a demo lead, no phone call or link can follow', async () => {
    const { lead } = await createLead(
      form({
        source: 'meta_ads_sim',
        externalId: 'lg-demo',
        consent: undefined,
        contact: { name: 'Demo', phone: demoNumber },
      }),
    );
    expect(lead.contact).toMatchObject({ phone: '+910000012345', isDemo: true });
  });
  it('a public form cannot create a demo lead: the number is just an unreadable phone', async () => {
    const { lead } = await createLead(
      form({
        externalId: 'wf-demo',
        contact: { name: 'Mallory', phone: demoNumber, email: 'm@example.com' },
      }),
    );
    expect(lead.contact.isDemo).toBe(false);
    expect(lead.contact.phone).toBeUndefined();
  });
});
