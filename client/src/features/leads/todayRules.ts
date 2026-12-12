// ASSUMPTION (the PRD defines the Today queue as "awaiting first reply, oldest first, with age"
// and "follow-ups due", but sets no first-response target): a lead is PAST THE TARGET when it has
// waited more than one hour without a first reply. One named constant, so it is easy to change.
export const FIRST_RESPONSE_TARGET_MS = 60 * 60 * 1000;

export const isPastTarget = (awaitingForMs: number): boolean =>
  awaitingForMs > FIRST_RESPONSE_TARGET_MS;

// "Snooze to tomorrow 10:00" in the browser's local time (PRD 9.5 uses TZ_APP; the browser's zone
// stands in for it until the business timezone is exposed to the client).
export function tomorrowAt10(now: Date): Date {
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(10, 0, 0, 0);
  return next;
}
