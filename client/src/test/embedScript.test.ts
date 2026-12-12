import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FILE = resolve(process.cwd(), 'public/embed.js'); // vitest runs from client/
const SOURCE = readFileSync(FILE, 'utf8');
const ORIGIN = 'https://jawab.example';

function addScript(
  attrs: Record<string, string> = { 'data-form': 'key1' },
  parent = document.body,
) {
  const s = document.createElement('script');
  s.setAttribute('src', `${ORIGIN}/embed.js`);
  for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
  parent.append(s);
  return s;
}
// Runs the real file the way a browser does: as a classic script, once.
const load = () => new Function(SOURCE)();
const frames = () => [...document.querySelectorAll('iframe')];
const post = (data: unknown, origin: string, source: MessageEventSource | null) =>
  window.dispatchEvent(new MessageEvent('message', { data, origin, source }));

beforeEach(() => {
  document.body.innerHTML = '';
  delete (window as unknown as { Jawab?: unknown }).Jawab;
});
afterEach(() => vi.useRealTimers());

describe('embed.js', () => {
  it('is small: under 3,072 bytes', () => {
    expect(statSync(FILE).size).toBeLessThan(3072);
  });

  it('puts one hosted-form iframe right after its script, from the script own origin', () => {
    const s = addScript();
    load();
    expect(frames()).toHaveLength(1);
    const f = frames()[0]!;
    expect(s.nextElementSibling).toBe(f);
    const url = new URL(f.src);
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe('/f/key1');
    expect(f.title).toBe('Contact form');
    expect(f.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-forms');
  });

  it('passes the page address (without query) and UTM values, and nothing else from the URL', () => {
    window.history.replaceState(
      {},
      '',
      '/landing?utm_source=google&utm_medium=cpc&utm_campaign=spring&token=SECRET&email=a@b.c',
    );
    addScript();
    load();
    const q = new URL(frames()[0]!.src).searchParams;
    expect(q.get('page')).toBe(`${window.location.origin}/landing`);
    expect(q.get('utm_source')).toBe('google');
    expect(q.get('utm_medium')).toBe('cpc');
    expect(q.get('utm_campaign')).toBe('spring');
    expect([...q.keys()].sort()).toEqual(['page', 'utm_campaign', 'utm_medium', 'utm_source']);
    expect(frames()[0]!.src).not.toContain('SECRET');
    window.history.replaceState({}, '', '/');
  });

  it('supports several embeds on one page, and running twice never doubles them', () => {
    addScript({ 'data-form': 'one' });
    addScript({ 'data-form': 'two' });
    load();
    expect(frames().map((f) => new URL(f.src).pathname)).toEqual(['/f/one', '/f/two']);
    window.Jawab!.scan(); // what an async loader or a single-page app would call
    expect(frames()).toHaveLength(2);
    load(); // the script included twice
    expect(frames()).toHaveLength(2);
  });

  it('picks up a form added after the script ran when scan() is called (async-safe)', () => {
    load();
    expect(frames()).toHaveLength(0);
    addScript({ 'data-form': 'late' });
    window.Jawab!.scan();
    expect(frames()).toHaveLength(1);
  });

  it('ignores a script tag without data-form', () => {
    addScript({});
    load();
    expect(frames()).toHaveLength(0);
  });

  it('exposes exactly one global, Jawab', () => {
    const before = new Set(Object.keys(window));
    addScript();
    load();
    const added = Object.keys(window).filter((k) => !before.has(k));
    expect(added).toEqual(['Jawab']);
  });

  it('resizes only on a message from the right origin AND the right window', () => {
    addScript();
    load();
    const f = frames()[0]!;
    const own = f.contentWindow;
    post({ type: 'jawab:resize', height: 777 }, ORIGIN, own);
    expect(f.style.height).toBe('777px');
    post({ type: 'jawab:resize', height: 900 }, 'https://evil.example', own); // wrong origin
    expect(f.style.height).toBe('777px');
    post({ type: 'jawab:resize', height: 900 }, ORIGIN, window); // wrong source
    expect(f.style.height).toBe('777px');
    post({ type: 'other', height: 900 }, ORIGIN, own);
    post({ type: 'jawab:resize', height: '900' }, ORIGIN, own);
    post(null, ORIGIN, own);
    expect(f.style.height).toBe('777px');
  });

  it('clamps absurd heights', () => {
    addScript();
    load();
    const f = frames()[0]!;
    post({ type: 'jawab:resize', height: 10_000_000 }, ORIGIN, f.contentWindow);
    expect(f.style.height).toBe('5000px');
    post({ type: 'jawab:resize', height: -5 }, ORIGIN, f.contentWindow);
    expect(f.style.height).toBe('100px');
  });

  it('adds a plain link to the hosted form if the frame never reports in (blocked)', () => {
    vi.useFakeTimers();
    addScript();
    load();
    vi.advanceTimersByTime(8001);
    const link = document.querySelector('a')!;
    expect(link.href).toBe(`${ORIGIN}/f/key1`);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener');
  });

  it('adds no link when the frame did report in', () => {
    vi.useFakeTimers();
    addScript();
    load();
    post({ type: 'jawab:resize', height: 500 }, ORIGIN, frames()[0]!.contentWindow);
    vi.advanceTimersByTime(9000);
    expect(document.querySelector('a')).toBeNull();
  });
});

declare global {
  interface Window {
    Jawab?: { v: number; scan: () => void };
  }
}
