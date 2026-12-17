import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeadSummary } from '../features/leads/types';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { makeDetail, makeLead, makeUser, sessionFor, TEAM } from '../test/leadFixtures';
import { mockSocketFactory } from '../test/mockSocket';
import { renderApp } from '../test/renderApp';
import type { Role } from '../types/api';

const BUSINESSES = ['b1', 'b2'].map((id) => ({
  id,
  name: id === 'b1' ? 'Alpha Realty' : 'Beta Dental',
  vertical: 'real_estate',
  city: null,
  serviceAreas: [],
  isArchived: false,
  createdAt: '2026-01-01',
}));
const lead = (id: string, name: string, businessId = 'b1'): LeadSummary =>
  makeLead({
    id,
    businessId,
    contact: { name, phone: '+919876543210', phoneRaw: null, email: null, isDemo: false },
  });

interface Setup {
  role?: Role;
  entry?: string;
  demoMode?: boolean;
  extra?: Record<string, FakeHandler>;
  markMs?: number;
}
function setup({
  role = 'business_owner',
  entry = '/app/inbox',
  demoMode = false,
  extra = {},
  markMs = 400,
}: Setup = {}) {
  const sock = mockSocketFactory();
  const lists: Record<string, LeadSummary[]> = {
    b1: [lead('old1', 'Old Person')],
    b2: [lead('o2', 'Beta Person', 'b2')],
  };
  const api = installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /config': () => ({ status: 200, data: { demoMode } }),
    'GET /businesses': () => ({ status: 200, data: { data: BUSINESSES, meta: {} } }),
    'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
    'GET /businesses/b2/team': () => ({ status: 200, data: { data: TEAM } }),
    'GET /businesses/b1/leads': () => ({
      status: 200,
      data: {
        data: lists.b1,
        meta: { page: 1, limit: 25, total: lists.b1!.length, totalPages: 1 },
      },
    }),
    'GET /businesses/b2/leads': () => ({
      status: 200,
      data: {
        data: lists.b2,
        meta: { page: 1, limit: 25, total: lists.b2!.length, totalPages: 1 },
      },
    }),
    ...extra,
  });
  const view = renderApp(entry, { socketFactory: sock.factory, flushMs: 0, markMs });
  return { ...view, api, sock, lists, user: userEvent.setup() };
}
const created = (leadId: string, businessId = 'b1') => ({
  leadId,
  businessId,
  source: 'web_form',
  createdAt: '2026-12-17T10:00:00.000Z',
});
const updated = (leadId: string, businessId = 'b1') => ({
  leadId,
  businessId,
  status: 'contacted',
  version: 1,
  assignedTo: null,
  updatedAt: '2026-12-17T10:00:00.000Z',
});
const listRow = (name: string) => screen.findByText(name).then((n) => n.closest('li')!);
const connect = async (t: ReturnType<typeof setup>) => {
  await waitFor(() => expect(t.sock.sockets.length).toBeGreaterThan(0));
  await act(async () => t.sock.last.serverEmit('connect'));
};

afterEach(() => sessionStorage.clear());

describe('live updates: the event is for the business on screen', () => {
  it('a new lead refetches the list, shows the row with the word "New", and announces it politely', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    expect(t.api.count('GET /businesses/b1/leads')).toBe(1);

    t.lists.b1 = [lead('new1', 'Fresh Person'), ...t.lists.b1!];
    await act(async () => t.sock.last.serverEmit('lead:created', created('new1')));
    const row = await listRow('Fresh Person');
    expect(t.api.count('GET /businesses/b1/leads')).toBe(2);
    expect(row.querySelector('[data-live-word]')).toHaveTextContent('New'); // a word, not only a colour
    expect(row).toHaveAttribute('data-live', 'new');
    expect(screen.getByTestId('live-announcer')).toHaveTextContent('New lead received');
    const announcer = screen.getByTestId('live-announcer');
    expect(announcer).toHaveAttribute('aria-live', 'polite');
    expect(announcer.textContent).not.toMatch(/Fresh|Person/); // says that, never who
    // the mark goes away by itself
    await waitFor(
      () => expect(row.querySelector('[data-live-word]')?.textContent?.trim()).toBe(''),
      { timeout: 2000 },
    );
  });

  it('an update marks the row "Updated" and refetches the lists and the open lead', async () => {
    const t = setup({ entry: '/app/inbox' });
    await screen.findByText('Old Person');
    await connect(t);
    await act(async () => t.sock.last.serverEmit('lead:updated', updated('old1')));
    const row = await listRow('Old Person');
    await waitFor(() => expect(row.querySelector('[data-live-word]')).toHaveTextContent('Updated'));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(2);
    expect(screen.getByTestId('live-announcer')).toHaveTextContent('A lead was updated');
  });

  it('events that come close together become ONE refetch', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    await act(async () => {
      for (const id of ['a', 'b', 'c']) t.sock.last.serverEmit('lead:created', created(id));
    });
    await waitFor(() => expect(t.api.count('GET /businesses/b1/leads')).toBe(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(2);
    expect(screen.getByTestId('live-announcer')).toHaveTextContent('3 new leads received');
  });
});

describe('live updates: the open lead', () => {
  it('a triaged event turns "Analysing…" into the result without a reload', async () => {
    let current = makeDetail({
      id: 'd1',
      ai: {
        ...makeDetail().ai,
        status: 'pending',
        score: null,
        urgency: null,
        summary: null,
        model: null,
      },
    });
    const t = setup({
      entry: '/app/leads/d1',
      extra: {
        'GET /leads/d1': () => ({ status: 200, data: { lead: current } }),
        'GET /leads/d1/replies': () => ({ status: 200, data: { replies: [] } }),
      },
    });
    await screen.findByText('Analysing…');
    await connect(t);
    current = makeDetail({
      id: 'd1',
      ai: {
        ...makeDetail().ai,
        status: 'done',
        model: 'gemini-3.5-flash-lite',
        score: 88,
        urgency: 'hot',
        summary: 'Wants a flat.',
      },
    });
    await act(async () =>
      t.sock.last.serverEmit('lead:triaged', {
        leadId: 'd1',
        businessId: 'b1',
        urgency: 'hot',
        score: 88,
        language: 'en',
      }),
    );
    expect(await screen.findByText(/88 out of 100/)).toBeInTheDocument();
    expect(screen.queryByText('Analysing…')).toBeNull();
    expect(t.api.count('GET /leads/d1')).toBe(2);
  });

  it('an update to a different lead does not refetch the one that is open', async () => {
    const t = setup({
      entry: '/app/leads/d2',
      extra: {
        'GET /leads/d2': () => ({ status: 200, data: { lead: makeDetail({ id: 'd2' }) } }),
        'GET /leads/d2/replies': () => ({ status: 200, data: { replies: [] } }),
      },
    });
    await screen.findByRole('group', { name: /lead score/i });
    await connect(t);
    await act(async () => t.sock.last.serverEmit('lead:updated', updated('someone-else')));
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /leads/d2')).toBe(1);
  });
});

describe('live updates: events for any other business change nothing', () => {
  it('an admin hears every business of the agency, but only the one on screen is applied', async () => {
    const t = setup({ role: 'agency_admin', entry: '/app/inbox?b=b1' });
    await screen.findByText('Old Person');
    await connect(t);
    await act(async () => t.sock.last.serverEmit('lead:created', created('x9', 'b2')));
    await act(async () => t.sock.last.serverEmit('lead:updated', updated('o2', 'b2')));
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(1);
    expect(t.api.count('GET /businesses/b2/leads')).toBe(0);
    expect(screen.getByTestId('live-announcer')).toHaveTextContent('');
    expect(document.querySelector('[data-live]')).toBeNull();
  });

  it('malformed or id-less payloads are dropped', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    for (const bad of [
      null,
      undefined,
      'x',
      7,
      {},
      { leadId: 'a' },
      { businessId: 'b1' },
      { leadId: 1, businessId: 'b1' },
      { leadId: '', businessId: 'b1' },
    ]) {
      await act(async () => t.sock.last.serverEmit('lead:created', bad));
    }
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(1);
  });

  it('a business user is never shown another business even if a crafted ?b= asks for it', async () => {
    const t = setup({ role: 'business_owner', entry: '/app/inbox?b=b2' });
    await screen.findByText('Old Person'); // their own business b1
    await connect(t);
    await act(async () => t.sock.last.serverEmit('lead:created', created('z', 'b2')));
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /businesses/b2/leads')).toBe(0);
  });
});

describe('live updates: the connection follows the session and the business', () => {
  it('opens after sign-in with the real token function, and not at all while a password change is pending', async () => {
    const t = setup();
    await waitFor(() => expect(t.sock.sockets).toHaveLength(1));
    expect(typeof t.sock.last.options.auth).toBe('function');
    expect(t.sock.last.url).toBeUndefined(); // same origin unless VITE_SOCKET_URL is set
    t.unmount();

    const pending = mockSocketFactory();
    installFakeApi({
      ...sessionFor({ ...makeUser('business_owner'), mustChangePassword: true }),
      'GET /config': () => ({ status: 200, data: { demoMode: false } }),
    });
    renderApp('/app/inbox', { socketFactory: pending.factory });
    await screen.findByRole('heading', { name: /change/i });
    expect(pending.sockets).toHaveLength(0);
  });

  it('logging out disconnects the socket and clears every cached lead', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    const socket = t.sock.last;
    expect(
      t.queryClient
        .getQueryCache()
        .getAll()
        .some((q) => q.queryKey[0] === 'leads'),
    ).toBe(true);
    t.queryClient.setQueryData(['anything', 'private'], { name: 'someone' }); // everything goes, not only leads
    await t.user.click(screen.getByRole('button', { name: /log out/i }));
    await waitFor(() => expect(socket.disconnected).toBe(true));
    expect(t.queryClient.getQueryData(['anything', 'private'])).toBeUndefined();
    expect(
      t.queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => q.queryKey[0] === 'leads'),
    ).toEqual([]);
    // an event that still arrives on the dead socket does nothing
    const before = t.api.count('GET /businesses/b1/leads');
    await act(async () => socket.serverEmit('lead:created', created('late')));
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(before);
    expect(screen.queryByText('Fresh Person')).toBeNull();
  });

  it('switching business closes the old socket and opens a new one; the old one can no longer change the screen', async () => {
    const t = setup({ role: 'agency_admin', entry: '/app/inbox?b=b1' });
    await screen.findByText('Old Person');
    await connect(t);
    const first = t.sock.last;
    await t.user.selectOptions(screen.getByLabelText('Business'), 'b2');
    await screen.findByText('Beta Person');
    expect(first.disconnected).toBe(true);
    await waitFor(() => expect(t.sock.sockets).toHaveLength(2));
    await act(async () => t.sock.last.serverEmit('connect'));
    const b1Calls = t.api.count('GET /businesses/b1/leads');
    await act(async () => first.serverEmit('lead:created', created('stale', 'b1')));
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(b1Calls);
    expect(screen.queryByText('Old Person')).toBeNull();
    // the new socket applies events for the new business
    await act(async () => t.sock.last.serverEmit('lead:updated', updated('o2', 'b2')));
    await waitFor(() => expect(t.api.count('GET /businesses/b2/leads')).toBe(2));
  });

  it('every reconnect refetches this business (events are not replayed)', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    expect(t.api.count('GET /businesses/b1/leads')).toBe(1);
    await act(async () => t.sock.last.serverEmit('disconnect', 'transport close'));
    await act(async () => t.sock.last.serverEmit('connect'));
    await waitFor(() => expect(t.api.count('GET /businesses/b1/leads')).toBe(2));
    await act(async () => t.sock.last.serverEmit('disconnect', 'transport close'));
    await act(async () => t.sock.last.serverEmit('connect'));
    await waitFor(() => expect(t.api.count('GET /businesses/b1/leads')).toBe(3));
  });

  it("a reconnect touches only this business: another business's cached data is left alone", async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    t.queryClient.setQueryData(['leads', 'b2', 'list', 'other'], { pages: [] });
    await act(async () => t.sock.last.serverEmit('disconnect', 'transport close'));
    await act(async () => t.sock.last.serverEmit('connect'));
    await waitFor(() => expect(t.api.count('GET /businesses/b1/leads')).toBe(2));
    expect(t.queryClient.getQueryState(['leads', 'b2', 'list', 'other'])?.isInvalidated).toBe(
      false,
    );
  });

  it('the first connect does not refetch (the page just loaded)', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    await new Promise((r) => setTimeout(r, 80));
    expect(t.api.count('GET /businesses/b1/leads')).toBe(1);
  });
});

describe('connection indicator', () => {
  it('says Connecting, Live, Reconnecting and Offline in words', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    const status = () => screen.getByTestId('connection');
    await waitFor(() => expect(status()).toHaveTextContent('Connecting…'));
    await act(async () => t.sock.last.serverEmit('connect'));
    expect(status()).toHaveTextContent('Live');
    expect(status()).toHaveAttribute('role', 'status');
    await act(async () => t.sock.last.serverEmit('disconnect', 'transport close'));
    expect(status()).toHaveTextContent('Reconnecting…');
    for (let i = 0; i < 3; i += 1)
      await act(async () => t.sock.last.serverEmit('connect_error', new Error('x')));
    expect(status()).toHaveTextContent('Offline: live updates are paused');
  });

  it('is not shown when there is nothing to connect to (an admin with no business chosen)', async () => {
    const t = setup({ role: 'agency_admin', entry: '/app/inbox' });
    await screen.findByLabelText('Business');
    expect(t.sock.sockets).toHaveLength(0);
    expect(screen.queryByTestId('connection')).toBeNull();
  });
});

describe('motion and layout', () => {
  it('the highlight animation is switched off for people who ask for reduced motion', () => {
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*{\s*\.live-flash\s*{\s*animation: none;/,
    );
    // it only changes the background: nothing that could move the layout
    const keyframes = css.slice(css.indexOf('@keyframes live-flash'), css.indexOf('.live-flash {'));
    expect(keyframes).not.toMatch(/height|width|margin|padding|top|left|transform|position/);
  });
});

describe('demo banner', () => {
  it('shows in demo mode, says what is fictional, and stays dismissed for the session', async () => {
    const first = setup({ demoMode: true });
    const banner = await screen.findByRole('region', { name: /demo notice/i });
    expect(banner).toHaveTextContent(/fictional/i);
    expect(banner).toHaveTextContent(/Meta Lead Ads are simulated/i);
    expect(banner).toHaveTextContent(/analysis card says where its score came from/i);
    await first.user.click(within(banner).getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByRole('region', { name: /demo notice/i })).toBeNull();
    expect(sessionStorage.getItem('jawab.demoBanner.dismissed')).toBe('1');
    first.unmount();

    // the same session (a reload): still dismissed
    setup({ demoMode: true });
    await screen.findByText('Old Person');
    expect(screen.queryByRole('region', { name: /demo notice/i })).toBeNull();
    // a new session: back
    sessionStorage.clear();
  });

  it('is absent outside demo mode, and is not shown to people who are not signed in', async () => {
    setup({ demoMode: false });
    await screen.findByText('Old Person');
    expect(screen.queryByRole('region', { name: /demo notice/i })).toBeNull();
  });

  it('a signed-out visitor never sees it', async () => {
    installFakeApi({
      'POST /auth/refresh': () => ({ status: 401, data: {} }),
      'GET /config': () => ({ status: 200, data: { demoMode: true } }),
    });
    renderApp('/');
    await screen.findByRole('link', { name: /log in/i });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('region', { name: /demo notice/i })).toBeNull();
  });
});

describe('the personal data rule', () => {
  it('an event payload with extra personal fields is read for its two ids only', async () => {
    const t = setup();
    await screen.findByText('Old Person');
    await connect(t);
    await act(async () =>
      t.sock.last.serverEmit('lead:created', {
        ...created('p1'),
        name: 'LEAK NAME',
        phone: '+919999999999',
        message: 'LEAK TEXT',
      }),
    );
    await waitFor(() => expect(t.api.count('GET /businesses/b1/leads')).toBe(2));
    expect(document.body.textContent).not.toMatch(/LEAK|9999999999/);
    vi.restoreAllMocks();
  });
});
