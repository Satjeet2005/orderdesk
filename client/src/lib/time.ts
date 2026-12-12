const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "just now", "5 min ago", "3 h ago", "2 d ago", "3 w ago". `now` is injectable for tests. */
export function formatAge(iso: string, now: number = Date.now()): string {
  const ms = Math.max(0, now - new Date(iso).getTime());
  if (ms < MIN) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`;
  if (ms < 14 * DAY) return `${Math.floor(ms / DAY)} d ago`;
  return `${Math.floor(ms / (7 * DAY))} w ago`;
}

/** A duration like "12 min", "3 h 5 min", "2 d 4 h". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / MIN));
  if (total < 60) return `${total} min`;
  if (total < 24 * 60) {
    const m = total % 60;
    return `${Math.floor(total / 60)} h${m ? ` ${m} min` : ''}`;
  }
  const h = Math.floor((total % (24 * 60)) / 60);
  return `${Math.floor(total / (24 * 60))} d${h ? ` ${h} h` : ''}`;
}

export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
