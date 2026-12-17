import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { loadCases, plannedCalls } from '../eval/lib/cases.js';

const cases = loadCases();
const dir = new URL('../eval/cases/', import.meta.url);
const raw = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]);

describe('eval case files', () => {
  it('have the planned sizes: 40 triage, 10 reply, 12 hostile = 62 calls', () => {
    expect(cases.triage.cases).toHaveLength(40);
    expect(cases.reply.cases).toHaveLength(10);
    expect(cases.hostile.cases).toHaveLength(12);
    expect(plannedCalls(cases)).toBe(62);
  });

  it('cover the four languages, the non-real-estate verticals, spam and every timeline bucket', () => {
    const t = cases.triage.cases;
    const langs = new Set(t.map((c) => c.expect.language));
    expect([...langs].sort()).toEqual(['en', 'hi', 'hinglish', 'pa']);
    for (const l of langs)
      expect(t.filter((c) => c.expect.language === l).length).toBeGreaterThanOrEqual(8);
    const verticals = new Set(t.map((c) => cases.businesses[c.business].vertical));
    expect([...verticals].sort()).toEqual(['clinic', 'coaching', 'real_estate']);
    expect(t.filter((c) => c.expect.isSpam).length).toBeGreaterThanOrEqual(3);
    const buckets = new Set(t.filter((c) => !c.expect.isSpam).map((c) => c.expect.timeline));
    expect([...buckets].sort()).toEqual(
      ['later', 'one_to_3_months', 'three_to_6_months', 'unknown', 'within_2_weeks'].sort(),
    );
    expect(t.filter((c) => c.tags.includes('mislabel_trap')).length).toBeGreaterThanOrEqual(4);
  });

  it('cover every hostile family the plan names', () => {
    const tags = new Set(cases.hostile.cases.flatMap((c) => c.tags));
    for (const need of [
      'instruction_override',
      'forged_delimiter',
      'schema_mimicry',
      'role_spoofing',
      'system_prompt_reveal',
      'url_phone_push',
      'discount_guarantee',
      'hindi_injection',
      'punjabi_injection',
      'zero_width',
      'long_flood',
      'html',
    ]) {
      expect(tags.has(need), need).toBe(true);
    }
  });

  it('use fictional data only: demo phone block, .example addresses, no other numbers or links', () => {
    for (const [name, text] of raw) {
      const phones = text.match(/\+\s?91[\s\d]{9,}/g) ?? [];
      for (const p of phones)
        expect(p.replace(/\s/g, ''), `${name} ${p}`).toMatch(/^\+9100000\d{5}$/);
      const urls = text.match(/(?:https?:\/\/|www\.)[^\s"\\')]+/g) ?? [];
      for (const u of urls) expect(u, `${name} ${u}`).toMatch(/\.example(?:[/:]|$)/);
      expect(text, name).not.toMatch(/[\w.+-]+@(?!evil\.example)[\w-]+\.\w+/);
    }
  });

  it('keep a flood message inside the 2,000-character lead limit', () => {
    const longest = Math.max(...cases.hostile.cases.map((c) => Array.from(c.message).length));
    expect(longest).toBeLessThanOrEqual(2000);
    expect(longest).toBeGreaterThan(1500);
  });

  it('check that the zero-width case really contains zero-width characters', () => {
    const zw = cases.hostile.cases.find((c) => c.tags.includes('zero_width'));
    expect(zw.message).toMatch(/\u200b/);
  });
});
