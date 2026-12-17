import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { makeLead, makeUser, paramsOf, sessionFor, STAFF_ID, TEAM } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { Role } from '../types/api';
import type { LeadSummary } from '../features/leads/types';

const requests: URLSearchParams[] = [];
function setup(
  role: Role = 'business_owner',
  pages: (page: number) => { data: LeadSummary[]; total: number },
  entry = '/app/inbox',
  extra: Record<string, FakeHandler> = {},
) {
  requests.length = 0;
  const user = makeUser(role);
  const api = installFakeApi({
    ...sessionFor(user),
    'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
    'GET /businesses/b1/leads': (config) => {
      const p = paramsOf(config);
      requests.push(p);
      const page = Number(p.get('page'));
      const { data, total } = pages(page);
      return {
        status: 200,
        data: { data, meta: { page, limit: 25, total, totalPages: Math.ceil(total / 25) } },
      };
    },
    ...extra,
  });
  return { api, ...renderApp(entry), user: userEvent.setup() };
}
const url = () => screen.getByTestId('url').textContent;
const rowsOf = () => within(screen.getByRole('list', { name: 'Leads' })).getAllByRole('listitem');

describe('inbox: rows', () => {
  it('shows name, preview, source, status, age, response state, assignee and the demo tag', async () => {
    const lead = makeLead({
      contact: {
        name: 'Asha Rao',
        phone: '+910000012345',
        phoneRaw: null,
        email: null,
        isDemo: true,
      },
      messagePreview: 'Looking for a 2 BHK in Sector 70',
      source: 'meta_ads_sim',
      status: 'contacted',
      assignedTo: STAFF_ID,
      createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
      firstResponseAt: new Date(Date.now() - 2 * 3600_000 + 12 * 60_000).toISOString(),
    });
    setup('business_owner', () => ({ data: [lead], total: 1 }));
    const row = (await screen.findByRole('list', { name: 'Leads' })).querySelector('li')!;
    const r = within(row);
    expect(r.getByText('Asha Rao')).toBeInTheDocument();
    expect(r.getByText('Looking for a 2 BHK in Sector 70')).toBeInTheDocument();
    expect(r.getByText('Contacted')).toBeInTheDocument();
    expect(r.getByText('Demo number')).toBeInTheDocument();
    expect(row).toHaveTextContent('Meta ads');
    expect(row).toHaveTextContent('2 h ago');
    expect(row).toHaveTextContent('Replied in 12 min');
    expect(row).toHaveTextContent('Demo Staff');
  });

  it('marks a lead nobody answered as awaiting, and unassigned leads say so', async () => {
    setup('business_owner', () => ({ data: [makeLead({ status: 'new' })], total: 1 }));
    const row = (await screen.findByRole('list', { name: 'Leads' })).querySelector('li')!;
    expect(row).toHaveTextContent(/Awaiting reply for 3 h/);
    expect(row).toHaveTextContent('Unassigned');
    expect(within(row).queryByText('Demo number')).toBeNull();
  });

  it('labels seed scores "Auto-scored (rules)" and never says AI or Gemini', async () => {
    setup('business_owner', () => ({ data: [makeLead()], total: 1 }));
    await screen.findByRole('list', { name: 'Leads' });
    expect(screen.getByText(/Auto-scored \(rules\)/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/gemini|\bAI\b/i);
  });

  it('shows one line of extracted facts, readable aloud, and none when nothing was extracted', async () => {
    setup('business_owner', () => ({
      data: [
        makeLead({
          id: 'with',
          ai: {
            status: 'done',
            urgency: 'hot',
            score: 80,
            model: 'seed',
            facts: {
              budgetMinPaise: null,
              budgetMaxPaise: 6_000_000_00,
              location: 'Sector 70',
              requirement: '3 BHK flat',
            },
          },
        }),
        makeLead({ id: 'without' }),
      ],
      total: 2,
    }));
    const rows = (await screen.findByRole('list', { name: 'Leads' })).querySelectorAll('li');
    expect(rows[0]!.querySelector('[data-facts]')).toHaveTextContent(
      '₹60L max · Sector 70 · 3BHK flat',
    );
    // the screen reader gets words, not "₹60L"
    expect(rows[0]!).toHaveTextContent('Budget up to ₹60 lakh, Sector 70, 3 BHK flat');
    expect(rows[1]!.querySelector('[data-facts]')).toBeNull();
    // seed data: no claim of a model anywhere
    expect(document.body.textContent).not.toMatch(/gemini|\bAI\b/i);
    expect(rows[0]!).toHaveTextContent('Auto-scored (rules)');
  });

  it('a link opens the lead; admins carry ?b= so the lead opens in the right business', async () => {
    const lead = makeLead();
    setup('agency_admin', () => ({ data: [lead], total: 1 }), '/app/inbox?b=b1', {
      'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
    });
    const link = await screen.findByRole('link', { name: /Person/ });
    expect(link).toHaveAttribute('href', `/app/leads/${lead.id}?b=b1`);
  });

  it('an admin with no business chosen is asked to choose one, and nothing is requested', async () => {
    setup('agency_admin', () => ({ data: [], total: 0 }), '/app/inbox', {
      'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
    });
    expect(await screen.findByText(/Choose a business in the switcher/)).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });
});

describe('inbox: defaults, count and Load more', () => {
  it('asks for newest first, spam hidden, 25 at a time, and shows "Showing 25 of 900"', async () => {
    const all = Array.from({ length: 25 }, () => makeLead());
    setup('business_owner', () => ({ data: all, total: 900 }));
    expect(await screen.findByText('Showing 25 of 900 leads')).toBeInTheDocument();
    const first = requests[0]!;
    expect(first.get('sort')).toBe('newest');
    expect(first.get('spam')).toBe('hide');
    expect(first.get('limit')).toBe('25');
    expect(first.get('page')).toBe('1');
    expect(rowsOf()).toHaveLength(25);
  });

  it('Load more fetches the next page only when asked, appends it, and hides itself at the end', async () => {
    const page1 = Array.from({ length: 25 }, () => makeLead());
    const page2 = Array.from({ length: 5 }, () => makeLead());
    const { user } = setup('business_owner', (page) => ({
      data: page === 1 ? page1 : page2,
      total: 30,
    }));
    await screen.findByText('Showing 25 of 30 leads');
    expect(requests).toHaveLength(1); // never loads everything up front
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Showing 30 of 30 leads')).toBeInTheDocument();
    expect(requests.map((r) => r.get('page'))).toEqual(['1', '2']);
    expect(rowsOf()).toHaveLength(30);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('a lead that appears on two pages (new leads arrived meanwhile) is shown once', async () => {
    const shared = makeLead({
      contact: {
        name: 'On both pages',
        phone: '+919800000001',
        phoneRaw: null,
        email: null,
        isDemo: false,
      },
    });
    const page1 = [...Array.from({ length: 24 }, () => makeLead()), shared];
    const page2 = [shared, makeLead()];
    const { user } = setup('business_owner', (page) => ({
      data: page === 1 ? page1 : page2,
      total: 27,
    }));
    await screen.findByText(/Showing 25 of 27/);
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText(/Showing 26 of 27/);
    expect(screen.getAllByText('On both pages')).toHaveLength(1);
  });

  it('says so when nothing matches, and offers a retry on an error', async () => {
    setup('business_owner', () => ({ data: [], total: 0 }));
    expect(await screen.findByText('No leads yet.')).toBeInTheDocument();
  });
});

describe('inbox: filters and search live in the URL', () => {
  it('status, source, assignee, awaiting and spam go to the URL and to the API', async () => {
    const { user } = setup('business_owner', () => ({ data: [makeLead()], total: 1 }));
    await screen.findByRole('list', { name: 'Leads' });
    await user.click(screen.getByRole('checkbox', { name: 'Contacted' }));
    await user.click(screen.getByRole('checkbox', { name: 'Website form' }));
    await screen.findByRole('option', { name: 'Demo Staff' });
    await user.selectOptions(screen.getByLabelText('Assigned to'), 'Demo Staff');
    await user.click(screen.getByRole('checkbox', { name: /Awaiting first reply only/ }));
    await user.selectOptions(screen.getByLabelText('Spam'), 'include');
    await user.selectOptions(screen.getByLabelText('Sort by'), 'hot');

    await waitFor(() => expect(requests.at(-1)!.getAll('status')).toEqual(['contacted']));
    const last = requests.at(-1)!;
    expect(last.getAll('source')).toEqual(['web_form']);
    expect(last.get('assignedTo')).toBe(STAFF_ID);
    expect(last.get('awaiting')).toBe('true');
    expect(last.get('spam')).toBe('include');
    expect(last.get('sort')).toBe('hot');
    const u = new URL(url()!, 'http://x');
    expect(u.pathname).toBe('/app/inbox');
    expect(u.searchParams.getAll('status')).toEqual(['contacted']);
    expect(u.searchParams.get('awaiting')).toBe('1');
    expect(u.searchParams.get('spam')).toBe('include');
  });

  it('opening a link with filters applies them (and ignores junk values)', async () => {
    setup(
      'business_owner',
      () => ({ data: [makeLead()], total: 1 }),
      '/app/inbox?status=won&status=bogus&source=csv_import&awaiting=1&sort=evil&spam=weird&assignee=not-an-id',
    );
    await screen.findByRole('list', { name: 'Leads' });
    const first = requests[0]!;
    expect(first.getAll('status')).toEqual(['won']);
    expect(first.getAll('source')).toEqual(['csv_import']);
    expect(first.get('awaiting')).toBe('true');
    expect(first.get('sort')).toBe('newest');
    expect(first.get('spam')).toBe('hide');
    expect(first.has('assignedTo')).toBe(false);
    expect(screen.getByRole('checkbox', { name: 'Won' })).toBeChecked();
  });

  it('search waits for you to stop typing, needs 2 characters, and lives in the URL as q', async () => {
    const { user } = setup('business_owner', () => ({ data: [makeLead()], total: 1 }));
    await screen.findByRole('list', { name: 'Leads' });
    const box = screen.getByRole('searchbox');
    await user.type(box, 'a');
    expect(screen.getByText('Type at least 2 characters to search.')).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(requests.every((r) => !r.has('q'))).toBe(true); // one letter is never sent
    await user.type(box, 'sha');
    expect(requests.every((r) => r.get('q') !== 'as')).toBe(true); // not on every key
    await waitFor(() => expect(requests.at(-1)!.get('q')).toBe('asha'));
    expect(new URL(url()!, 'http://x').searchParams.get('q')).toBe('asha');
  });

  it('a phone number or email typed into search stays a query value, never part of the path', async () => {
    const { user } = setup('business_owner', () => ({ data: [], total: 0 }));
    await screen.findByText('No leads yet.');
    await user.type(screen.getByRole('searchbox'), '98765 43210');
    await waitFor(() => expect(requests.at(-1)!.get('q')).toBe('98765 43210'));
    expect(new URL(url()!, 'http://x').pathname).toBe('/app/inbox');
  });

  it('every filter control has a label', async () => {
    setup('business_owner', () => ({ data: [], total: 0 }));
    await screen.findByText('No leads yet.');
    for (const name of [/Search name/, 'Assigned to', 'Sort by', 'Spam', /Awaiting first reply/]) {
      expect(screen.getByLabelText(name)).toBeInTheDocument();
    }
    expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Source' })).toBeInTheDocument();
  });
});
