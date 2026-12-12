// The embedding page (embed.js) passes its UTM values and address to the iframe as URL parameters.
// Anyone can craft those, so every value is treated as untrusted: only short plain strings are
// kept, everything else is silently ignored. Nothing here is ever rendered as HTML.
export interface Attribution {
  pageUrl?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  referrerHost?: string;
}

// Letters and combining marks (any script, so Hindi and Punjabi vowel signs work), digits, space and a few harmless separators. No < > " ' & = ? % { } etc.
const PLAIN = /^[\p{L}\p{M}\p{N} _.,:;+\-/@#()]{1,100}$/u;
const HOST = /^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$/;
const MAX_PAGE_URL = 500;

function plain(value: string | null): string | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  return PLAIN.test(trimmed) ? trimmed : undefined;
}

// Keeps only the address without query string, fragment or credentials, and only http(s).
function pageUrl(value: string | null): string | undefined {
  if (value === null || value.length > 2000) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    const clean = `${url.origin}${url.pathname}`;
    return clean.length <= MAX_PAGE_URL ? clean : undefined;
  } catch {
    return undefined;
  }
}

function host(value: string | null): string | undefined {
  const lower = value?.trim().toLowerCase();
  return lower !== undefined && HOST.test(lower) ? lower : undefined;
}

export function readAttribution(search: string): Attribution | undefined {
  const q = new URLSearchParams(search);
  const attribution: Attribution = {};
  const set = <K extends keyof Attribution>(key: K, value: string | undefined) => {
    if (value !== undefined) attribution[key] = value;
  };
  set('pageUrl', pageUrl(q.get('page')));
  set('utmSource', plain(q.get('utm_source')));
  set('utmMedium', plain(q.get('utm_medium')));
  set('utmCampaign', plain(q.get('utm_campaign')));
  set('referrerHost', host(q.get('ref')));
  return Object.keys(attribution).length > 0 ? attribution : undefined;
}
