import { describe, it, expect } from 'vitest';
import { buildPeriodic } from '../src/jobs/periodic.js';
import { handlers } from '../src/jobs/handlers.js';

describe('worker periodic tasks', () => {
  it('the shipped handlers include triage_lead, so the sweeper is registered every minute', () => {
    expect(typeof handlers.triage_lead.run).toBe('function');
    expect(buildPeriodic(handlers)).toMatchObject([
      { name: 'sweep_pending_leads', everyMs: 60_000 },
    ]);
  });
  it('with no triage handler there is no sweeper (its jobs would only fail)', () => {
    expect(buildPeriodic({})).toEqual([]);
  });
});
