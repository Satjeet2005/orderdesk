import { describe, it, expect } from 'vitest';
import { replyLink } from '../src/utils/deepLinks.js';

const contact = { phone: '+919876543210', email: 'asha@example.com', isDemo: false };

describe('replyLink: WhatsApp', () => {
  it('uses wa.me with digits only (no plus) and the text percent-encoded', () => {
    const { url, disabledReason } = replyLink({
      channel: 'whatsapp',
      contact,
      text: 'Hi Asha & co: 50% off? #1 offer\nSee you @ 5',
    });
    expect(disabledReason).toBeNull();
    expect(url).toBe(
      'https://wa.me/919876543210?text=Hi%20Asha%20%26%20co%3A%2050%25%20off%3F%20%231%20offer%0ASee%20you%20%40%205',
    );
    expect(new URL(url).searchParams.get('text')).toBe(
      'Hi Asha & co: 50% off? #1 offer\nSee you @ 5',
    );
  });

  it('round-trips Hindi, Punjabi and emoji exactly', () => {
    for (const text of ['नमस्ते आशा जी', 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', 'Thanks 🙏 see you']) {
      const { url } = replyLink({ channel: 'whatsapp', contact, text });
      expect(new URL(url).searchParams.get('text')).toBe(text);
    }
  });

  it('a hostile text cannot add a query parameter or change the host', () => {
    const { url } = replyLink({
      channel: 'whatsapp',
      contact,
      text: 'x&phone=911111111111#frag?a=b',
    });
    const u = new URL(url);
    expect(u.host).toBe('wa.me');
    expect(u.pathname).toBe('/919876543210');
    expect([...u.searchParams.keys()]).toEqual(['text']);
    expect(u.hash).toBe('');
  });

  it('is never built for a demo lead, even with a phone: reason demo_number', () => {
    expect(
      replyLink({ channel: 'whatsapp', contact: { ...contact, isDemo: true }, text: 'x' }),
    ).toEqual({ url: null, disabledReason: 'demo_number' });
  });

  it('no phone: disabled with no_phone', () => {
    expect(replyLink({ channel: 'whatsapp', contact: { email: 'a@b.co' }, text: 'x' })).toEqual({
      url: null,
      disabledReason: 'no_phone',
    });
  });
});

describe('replyLink: email', () => {
  it('builds mailto with an encoded subject and body', () => {
    const { url } = replyLink({
      channel: 'email',
      contact,
      text: 'Hello & bye\nline 2',
      subject: 'Re: 2BHK?',
    });
    expect(url.startsWith('mailto:asha@example.com?')).toBe(true);
    const u = new URL(url);
    expect(u.searchParams.get('subject')).toBe('Re: 2BHK?');
    expect(u.searchParams.get('body')).toBe('Hello & bye\nline 2');
  });
  it('a hostile body cannot add a cc or bcc', () => {
    const { url } = replyLink({
      channel: 'email',
      contact,
      text: 'x&cc=evil@example.com&bcc=e@e.co',
    });
    expect([...new URL(url).searchParams.keys()]).toEqual(['body']);
  });
  it('disabled for demo leads and when there is no email', () => {
    expect(
      replyLink({ channel: 'email', contact: { ...contact, isDemo: true }, text: 'x' })
        .disabledReason,
    ).toBe('demo_number');
    expect(replyLink({ channel: 'email', contact: { phone: '+919876543210' }, text: 'x' })).toEqual(
      {
        url: null,
        disabledReason: 'no_email',
      },
    );
  });
});
