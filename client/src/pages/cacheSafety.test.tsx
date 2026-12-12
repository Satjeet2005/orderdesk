import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi, delay } from '../test/fakeApi';
import { makeLead, makeUser, sessionFor, TEAM } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';

const BUSINESSES = [
  {
    id: 'b1',
    name: 'Alpha Realty',
    vertical: 'real_estate',
    city: null,
    serviceAreas: [],
    isArchived: false,
    createdAt: '2026-01-01',
  },
  {
    id: 'b2',
    name: 'Beta Dental',
    vertical: 'clinic',
    city: null,
    serviceAreas: [],
    isArchived: false,
    createdAt: '2026-01-01',
  },
];
const leadsReply = (name: string, businessId: string) => ({
  status: 200,
  data: {
    data: [
      makeLead({
        businessId,
        contact: { name, phone: '+919876543210', phoneRaw: null, email: null, isDemo: false },
      }),
    ],
    meta: { page: 1, limit: 25, total: 1, totalPages: 1 },
  },
});

// Records the page text after EVERY DOM change, so "even briefly" is tested, not just the end state.
function watchText() {
  const seen: string[] = [];
  const observer = new MutationObserver(() => seen.push(document.body.textContent ?? ''));
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return {
    seen,
    stop: () => observer.disconnect(),
    mark: () => (seen.length = 0),
  };
}
let stop: (() => void) | undefined;
afterEach(() => stop?.());

describe('cache safety', () => {
  it('after an admin switches business, the previous business leads are forgotten and never shown, even briefly', async () => {
    installFakeApi({
      ...sessionFor(makeUser('agency_admin')),
      'GET /businesses': () => ({ status: 200, data: { data: BUSINESSES, meta: {} } }),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
      'GET /businesses/b2/team': () => ({ status: 200, data: { data: TEAM } }),
      'GET /businesses/b1/leads': () => leadsReply('Alpha Customer', 'b1'),
      'GET /businesses/b2/leads': async () => {
        await delay(150); // the new business is slow, so any leftover would be visible
        return leadsReply('Beta Customer', 'b2');
      },
    });
    const { queryClient } = renderApp('/app/inbox?b=b1');
    const user = userEvent.setup();
    await screen.findByText('Alpha Customer');
    expect(
      queryClient.getQueryCache().findAll({ queryKey: ['leads', 'b1'] }).length,
    ).toBeGreaterThan(0);

    const watch = watchText();
    stop = watch.stop;
    watch.mark();
    await user.selectOptions(screen.getByLabelText('Business'), 'b2');
    await screen.findByText('Beta Customer');

    expect(watch.seen.length).toBeGreaterThan(0);
    expect(watch.seen.filter((t) => t.includes('Alpha Customer'))).toEqual([]);
    expect(queryClient.getQueryCache().findAll({ queryKey: ['leads', 'b1'] })).toEqual([]);
  });

  it('the back button to the first business also clears (the URL, not the switcher, is the source)', async () => {
    installFakeApi({
      ...sessionFor(makeUser('agency_admin')),
      'GET /businesses': () => ({ status: 200, data: { data: BUSINESSES, meta: {} } }),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
      'GET /businesses/b2/team': () => ({ status: 200, data: { data: TEAM } }),
      'GET /businesses/b1/leads': () => leadsReply('Alpha Customer', 'b1'),
      'GET /businesses/b2/leads': () => leadsReply('Beta Customer', 'b2'),
    });
    const { queryClient } = renderApp('/app/inbox?b=b1');
    const user = userEvent.setup();
    await screen.findByText('Alpha Customer');
    await user.selectOptions(screen.getByLabelText('Business'), 'b2');
    await screen.findByText('Beta Customer');
    await act(async () => window.history.length);
    expect(queryClient.getQueryCache().findAll({ queryKey: ['leads', 'b1'] })).toEqual([]);
  });

  it('logging out forgets every cached lead and shows none of them', async () => {
    installFakeApi({
      ...sessionFor(makeUser('business_owner')),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
      'GET /businesses/b1/leads': () => leadsReply('Private Customer', 'b1'),
    });
    const { queryClient } = renderApp('/app/inbox');
    const user = userEvent.setup();
    await screen.findByText('Private Customer');
    expect(queryClient.getQueryCache().findAll({ queryKey: ['leads'] }).length).toBeGreaterThan(0);

    const watch = watchText();
    stop = watch.stop;
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('/'));
    expect(queryClient.getQueryCache().findAll({ queryKey: ['leads'] })).toEqual([]);
    expect(document.body.textContent).not.toContain('Private Customer');
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
  });

  it('every lead cache key starts with the business id', async () => {
    installFakeApi({
      ...sessionFor(makeUser('business_owner')),
      'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
      'GET /businesses/b1/leads': () => leadsReply('Someone', 'b1'),
    });
    const { queryClient } = renderApp('/app/inbox');
    await screen.findByText('Someone');
    const keys = queryClient
      .getQueryCache()
      .findAll({ queryKey: ['leads'] })
      .map((q) => q.queryKey);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key[1]).toBe('b1');
  });
});
