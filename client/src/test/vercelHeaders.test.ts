import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface Rule {
  source: string;
  headers: { key: string; value: string }[];
}
const config = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'vercel.json'), 'utf8')) as {
  headers: Rule[];
  rewrites: { source: string; destination: string }[];
};

// Vercel matches `source` against the path; the patterns used here are plain regular expressions
// (no :named parameters), so anchoring them is a faithful evaluation.
function headersFor(path: string): Record<string, string[]> {
  const applied: Record<string, string[]> = {};
  for (const rule of config.headers) {
    if (!new RegExp(`^${rule.source}$`).test(path)) continue;
    for (const { key, value } of rule.headers) (applied[key.toLowerCase()] ??= []).push(value);
  }
  return applied;
}

describe('vercel.json header rules', () => {
  it('lets only the hosted form be framed, by any site', () => {
    for (const path of ['/f/abc123', '/f/Zk_9-xyz', '/f/a/b']) {
      const h = headersFor(path);
      expect(h['content-security-policy'], path).toEqual(['frame-ancestors *']);
      expect(h['x-frame-options'], path).toBeUndefined();
    }
  });

  it('forbids framing everything else, with exactly one policy and no conflict', () => {
    const paths = [
      '/',
      '/login',
      '/register',
      '/app',
      '/app/inbox',
      '/embed.js',
      '/f',
      '/foo',
      '/fx/y',
      '/assets/index-abc.js',
      '/api/v1/auth/login',
    ];
    for (const path of paths) {
      const h = headersFor(path);
      expect(h['content-security-policy'], path).toEqual(["frame-ancestors 'none'"]);
      expect(h['x-frame-options'], path).toEqual(['DENY']);
    }
  });

  it('never sets two Content-Security-Policy or X-Frame-Options headers on one path', () => {
    for (const path of ['/f/abc', '/f', '/', '/embed.js', '/app/x', '/foo', '/f/']) {
      const h = headersFor(path);
      expect(h['content-security-policy']?.length ?? 0, path).toBeLessThanOrEqual(1);
      expect(h['x-frame-options']?.length ?? 0, path).toBeLessThanOrEqual(1);
    }
  });

  it('caches embed.js for an hour and nothing else', () => {
    expect(headersFor('/embed.js')['cache-control']).toEqual(['public, max-age=3600']);
    for (const path of ['/', '/f/abc', '/app', '/embed.json', '/xembed.js']) {
      expect(headersFor(path)['cache-control'], path).toBeUndefined();
    }
  });

  it('keeps the /api rewrite', () => {
    expect(config.rewrites).toContainEqual(
      expect.objectContaining({
        source: '/api/:path*',
        destination: expect.stringContaining('/api/:path*'),
      }),
    );
  });
});
