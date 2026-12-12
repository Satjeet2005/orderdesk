import { describe, expect, it } from 'vitest';
import { formatAge, formatDuration } from './time';

const NOW = new Date('2026-06-15T10:00:00Z').getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
describe('formatAge', () => {
  it('reads naturally and never goes negative', () => {
    expect(formatAge(ago(10_000), NOW)).toBe('just now');
    expect(formatAge(ago(5 * 60_000), NOW)).toBe('5 min ago');
    expect(formatAge(ago(3 * 3_600_000), NOW)).toBe('3 h ago');
    expect(formatAge(ago(2 * 86_400_000), NOW)).toBe('2 d ago');
    expect(formatAge(ago(21 * 86_400_000), NOW)).toBe('3 w ago');
    expect(formatAge(new Date(NOW + 60_000).toISOString(), NOW)).toBe('just now');
  });
});
describe('formatDuration', () => {
  it('formats minutes, hours and days', () => {
    expect(formatDuration(12 * 60_000)).toBe('12 min');
    expect(formatDuration(3 * 3_600_000 + 5 * 60_000)).toBe('3 h 5 min');
    expect(formatDuration(2 * 3_600_000)).toBe('2 h');
    expect(formatDuration(2 * 86_400_000 + 4 * 3_600_000)).toBe('2 d 4 h');
    expect(formatDuration(-5)).toBe('0 min');
  });
});
