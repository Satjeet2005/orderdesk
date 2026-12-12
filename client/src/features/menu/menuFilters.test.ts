import { describe, expect, it } from 'vitest';
import { applyFilterPatch, normalizeSearch, parseFilters, withPage } from './menuFilters';

const params = (query: string) => new URLSearchParams(query);

describe('normalizeSearch', () => {
  it('returns "" for fewer than 2 characters (after trimming) so it is never sent', () => {
    for (const text of ['', ' ', 'a', ' a ', '  ']) expect(normalizeSearch(text)).toBe('');
    expect(normalizeSearch('ab')).toBe('ab');
    expect(normalizeSearch('  pane ')).toBe('pane');
  });
  it('caps length at 50', () => {
    expect(normalizeSearch('x'.repeat(80))).toHaveLength(50);
  });
});

describe('parseFilters', () => {
  it('reads every filter from the URL', () => {
    expect(parseFilters(params('category=Wraps&veg=true&q=pan&page=3'))).toEqual({
      category: 'Wraps',
      veg: true,
      q: 'pan',
      page: 3,
    });
  });

  it('uses defaults for an empty URL', () => {
    expect(parseFilters(params(''))).toEqual({ category: '', veg: false, q: '', page: 1 });
  });

  it('falls back safely on junk', () => {
    const f = parseFilters(params('veg=yes&q=a&page=abc'));
    expect(f).toMatchObject({ veg: false, q: '', page: 1 });
    expect(parseFilters(params('page=-4')).page).toBe(1);
    expect(parseFilters(params('page=0')).page).toBe(1);
    expect(parseFilters(params('page=2.7')).page).toBe(2);
  });
});

describe('applyFilterPatch / withPage', () => {
  it('sets and clears filters and resets the page', () => {
    const next = applyFilterPatch(params('page=4&category=Mains'), {
      category: 'Wraps',
      veg: true,
    });
    expect(next.get('category')).toBe('Wraps');
    expect(next.get('veg')).toBe('true');
    expect(next.has('page')).toBe(false);

    const cleared = applyFilterPatch(next, { category: '', veg: false, q: '' });
    expect(cleared.toString()).toBe('');
  });

  it('leaves untouched filters alone', () => {
    expect(applyFilterPatch(params('category=Mains&q=chi'), { veg: true }).toString()).toBe(
      'category=Mains&q=chi&veg=true',
    );
  });

  it('withPage sets page n, and drops the param for page 1', () => {
    expect(withPage(params('q=chi'), 3).toString()).toBe('q=chi&page=3');
    expect(withPage(params('q=chi&page=3'), 1).toString()).toBe('q=chi');
  });
});
