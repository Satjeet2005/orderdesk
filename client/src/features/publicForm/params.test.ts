import { describe, expect, it } from 'vitest';
import { readAttribution } from './params';

const q = (o: Record<string, string>) => `?${new URLSearchParams(o)}`;

describe('readAttribution (parent-supplied URL parameters are untrusted)', () => {
  it('keeps ordinary values', () => {
    expect(
      readAttribution(
        q({
          page: 'https://shop.example/contact',
          utm_source: 'google',
          utm_medium: 'cpc',
          utm_campaign: 'spring-sale 2026',
          ref: 'www.google.com',
        }),
      ),
    ).toEqual({
      pageUrl: 'https://shop.example/contact',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'spring-sale 2026',
      referrerHost: 'www.google.com',
    });
  });

  it('returns nothing when there is nothing usable', () => {
    expect(readAttribution('')).toBeUndefined();
    expect(readAttribution(q({ utm_source: '<script>alert(1)</script>' }))).toBeUndefined();
  });

  it('drops anything that is not a short plain string', () => {
    for (const bad of [
      '<img src=x onerror=alert(1)>',
      'a"b',
      "a'b",
      'a&b=c',
      'a?b',
      'a%20b',
      '{{template}}',
      'x'.repeat(101),
      'line\nbreak',
      '',
      '   ',
    ]) {
      expect(readAttribution(q({ utm_source: bad })), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it('allows other scripts in campaign names', () => {
    expect(readAttribution(q({ utm_campaign: 'दिवाली ऑफर' }))?.utmCampaign).toBe('दिवाली ऑफर');
  });

  it('keeps only http(s) page addresses, without query, fragment or credentials', () => {
    const page = (value: string) => readAttribution(q({ page: value }))?.pageUrl;
    expect(page('https://a.example/p?token=SECRET#frag')).toBe('https://a.example/p');
    expect(page('https://user:pw@a.example/p')).toBe('https://a.example/p');
    expect(page('http://a.example/')).toBe('http://a.example/');
    expect(page('javascript:alert(1)')).toBeUndefined();
    expect(page('data:text/html,<b>x</b>')).toBeUndefined();
    expect(page('ftp://a.example/x')).toBeUndefined();
    expect(page('not a url')).toBeUndefined();
    expect(page(`https://a.example/${'x'.repeat(600)}`)).toBeUndefined();
  });

  it('accepts only a plain host name as the referrer', () => {
    const ref = (value: string) => readAttribution(q({ ref: value }))?.referrerHost;
    expect(ref('L.Facebook.com')).toBe('l.facebook.com');
    expect(ref('a.example/path')).toBeUndefined();
    expect(ref('a.example:8080')).toBeUndefined();
    expect(ref('<b>')).toBeUndefined();
    expect(ref('-bad.example')).toBeUndefined();
  });

  it('ignores unknown parameters and uses only the first value of a repeated one', () => {
    expect(readAttribution('?utm_source=a&utm_source=b&utm_term=zzz&other=1')).toEqual({
      utmSource: 'a',
    });
  });
});
