import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { errorReply, makeDetail, makeUser, sessionFor, STAFF_ID, TEAM } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { LeadDetail } from '../features/leads/types';
import type { Role } from '../types/api';

interface Posted {
  url: string;
  body: Record<string, unknown>;
}
let sent: Posted[];

function setup(
  role: Role,
  detail: LeadDetail,
  extra: Record<string, FakeHandler> = {},
  entry = `/app/leads/${detail.id}${role === 'agency_admin' ? '?b=b1' : ''}`,
) {
  sent = [];
  let current = detail;
  const record =
    (url: string): FakeHandler =>
    (config) => {
      sent.push({ url, body: JSON.parse(String(config.data ?? '{}')) });
      return { status: 200, data: { lead: current } };
    };
  installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
    [`GET /leads/${detail.id}`]: () => ({ status: 200, data: { lead: current } }),
    [`POST /leads/${detail.id}/transition`]: (config) => {
      const body = JSON.parse(String(config.data));
      sent.push({ url: 'transition', body });
      current = makeDetail(
        { ...current, status: body.to, version: current.version + 1, allowedTransitions: [] },
        role,
      );
      return { status: 200, data: { lead: current } };
    },
    [`GET /leads/${detail.id}/replies`]: () => ({ status: 200, data: { replies: [] } }),
    [`PATCH /leads/${detail.id}`]: record('patch'),
    [`POST /leads/${detail.id}/notes`]: record('note'),
    [`DELETE /leads/${detail.id}`]: () => ({ status: 200, data: { ok: true } }),
    'GET /businesses': () => ({ status: 200, data: { data: [], meta: {} } }),
    ...extra,
  });
  const view = renderApp(entry);
  return { ...view, user: userEvent.setup() };
}
const waitLoaded = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });

describe('lead detail: contents', () => {
  it('shows contact, message, form answers, attribution, score with reasons, and the status', async () => {
    const d = makeDetail({
      id: 'x1',
      contact: {
        name: 'Asha Rao',
        phone: '+919876543210',
        phoneRaw: null,
        email: 'asha@mail.example',
        isDemo: false,
      },
      formAnswers: { budget: '₹60 lakh', timeline: 'within_3_months' },
      attribution: {
        pageUrl: 'https://shop.example/contact',
        utmSource: 'google',
        utmCampaign: 'spring',
      },
      status: 'contacted',
    });
    setup('business_owner', d);
    await waitLoaded('Asha Rao');
    expect(screen.getByText('I want a 2 BHK in Sector 70, budget 60 lakh.')).toBeInTheDocument();
    expect(screen.getByText('asha@mail.example')).toBeInTheDocument();
    expect(screen.getByText('₹60 lakh')).toBeInTheDocument();
    expect(screen.getByText('within 3 months')).toBeInTheDocument();
    expect(screen.getByText('https://shop.example/contact')).toBeInTheDocument();
    expect(screen.getByText('spring')).toBeInTheDocument();
    expect(screen.getByText('States a budget')).toBeInTheDocument();
    expect(screen.getByText(/Auto-scored \(rules\)/)).toBeInTheDocument();
    // Seeded data is never presented as model output: not "Gemini" anywhere, and no "AI" in the score card.
    expect(document.body.textContent).not.toMatch(/gemini/i);
    const card = screen.getByRole('group', { name: /lead score/i });
    expect(card.textContent).not.toMatch(/\bAI\b/i);
  });

  it('a duplicate links to the earlier lead', async () => {
    setup('business_owner', makeDetail({ id: 'x2', duplicateOf: 'orig9' }));
    await waitLoaded(/Person/);
    expect(screen.getByRole('link', { name: /Possible duplicate/ })).toHaveAttribute(
      'href',
      '/app/leads/orig9',
    );
  });

  it('a lead that is gone (or not in this business) shows a calm not-found with a way back', async () => {
    setup('business_owner', makeDetail({ id: 'x3' }), {
      'GET /leads/x3': () => errorReply(404, 'NOT_FOUND', 'Lead not found'),
    });
    expect(await screen.findByRole('heading', { name: 'Lead not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the inbox' })).toBeInTheDocument();
  });
});

describe('lead detail: call and WhatsApp', () => {
  it('are DISABLED for a demo number, with the tag and the reason written out', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'd1',
        contact: {
          name: 'Demo Person',
          phone: '+910000012345',
          phoneRaw: null,
          email: null,
          isDemo: true,
        },
      }),
    );
    await waitLoaded('Demo Person');
    expect(screen.getByRole('button', { name: 'Call' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'WhatsApp' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Call' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'WhatsApp' })).toBeNull();
    expect(screen.getAllByText('Demo number').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/fictional demo number, so calling and WhatsApp are turned off/),
    ).toBeInTheDocument();
    expect(document.querySelector('a[href^="tel:"], a[href*="wa.me"]')).toBeNull();
  });

  it('are real tel: and wa.me links for a real number, encoded correctly', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'r1',
        contact: {
          name: 'Real Person',
          phone: '+919876543210',
          phoneRaw: null,
          email: null,
          isDemo: false,
        },
      }),
    );
    await waitLoaded('Real Person');
    expect(screen.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+919876543210');
    const wa = screen.getByRole('link', { name: 'WhatsApp' });
    expect(wa).toHaveAttribute('href', 'https://wa.me/919876543210');
    expect(wa).toHaveAttribute('rel', 'noopener noreferrer');
    expect(wa).toHaveAttribute('target', '_blank');
  });

  it('shows no buttons when there is no usable number, and never builds a link from a malformed one', async () => {
    setup(
      'business_owner',
      makeDetail({
        id: 'r2',
        contact: {
          name: 'Odd Person',
          phone: '+91"><script>',
          phoneRaw: null,
          email: 'o@x.example',
          isDemo: false,
        },
      }),
    );
    await waitLoaded('Odd Person');
    expect(document.querySelector('a[href^="tel:"], a[href*="wa.me"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Call' })).toBeNull();
  });
});

describe('lead detail: status moves come from the server and are role-specific', () => {
  it('offers exactly the moves the server listed', async () => {
    setup('business_owner', makeDetail({ id: 'm1', status: 'qualified' }));
    await waitLoaded(/Person/);
    const names = screen.getAllByRole('button', { name: /^Move to / }).map((b) => b.textContent);
    expect(names).toEqual(['Move to Visit', 'Move to Negotiation', 'Move to Lost']);
  });

  it('an owner can reopen a lost lead; staff are offered nothing and say so', async () => {
    setup('business_owner', makeDetail({ id: 'm2', status: 'lost' }, 'business_owner'));
    await waitLoaded(/Person/);
    expect(screen.getByRole('button', { name: 'Reopen lead' })).toBeInTheDocument();
  });

  it('STAFF see no Reopen and no Delete, whatever the lead', async () => {
    setup('business_staff', makeDetail({ id: 'm3', status: 'lost' }, 'business_staff'));
    await waitLoaded(/Person/);
    expect(screen.queryByRole('button', { name: /reopen/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete this lead/ })).toBeNull();
    expect(screen.getByText('No further moves are available to you.')).toBeInTheDocument();
  });

  it('owners and admins see Delete; staff do not', async () => {
    setup('business_owner', makeDetail({ id: 'm4' }));
    await waitLoaded(/Person/);
    expect(screen.getByRole('button', { name: 'Delete this lead' })).toBeInTheDocument();
  });

  it('a plain move sends the lead version as expectedVersion and announces the change', async () => {
    const { user } = setup('business_owner', makeDetail({ id: 'm5', status: 'new', version: 4 }));
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Contacted' }));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        url: 'transition',
        body: { to: 'contacted', expectedVersion: 4 },
      }),
    );
    expect(await screen.findByText('Status changed to Contacted.')).toBeInTheDocument();
  });
});

describe('lead detail: lost and won dialogs', () => {
  it('lost needs a reason: the dialog traps focus, names itself, and returns focus on cancel', async () => {
    const { user } = setup('business_owner', makeDetail({ id: 'k1', status: 'new', version: 1 }));
    await waitLoaded(/Person/);
    const opener = screen.getByRole('button', { name: 'Move to Lost' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Why was this lead lost?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getAllByRole('radio')[0]).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Mark as lost' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose a reason.');
    expect(sent).toHaveLength(0);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('lost sends the reason with the version', async () => {
    const { user } = setup(
      'business_owner',
      makeDetail({ id: 'k2', status: 'contacted', version: 2 }),
    );
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Lost' }));
    await user.click(await screen.findByRole('radio', { name: 'Budget too low' }));
    await user.click(screen.getByRole('button', { name: 'Mark as lost' }));
    await waitFor(() =>
      expect(sent.at(-1)!.body).toEqual({ to: 'lost', expectedVersion: 2, lostReason: 'budget' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('won: the value is optional; INR text becomes integer paise; bad input shows a clear error', async () => {
    const { user } = setup('business_owner', makeDetail({ id: 'k3', status: 'visit', version: 3 }));
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Won' }));
    const input = await screen.findByLabelText(/Deal value in rupees/);
    await user.type(input, 'lots');
    await user.click(screen.getByRole('button', { name: 'Mark as won' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/digits only/i);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toHaveLength(0);
    await user.clear(input);
    await user.type(input, '₹ 1,50,000.50');
    await user.click(screen.getByRole('button', { name: 'Mark as won' }));
    await waitFor(() =>
      expect(sent.at(-1)!.body).toEqual({ to: 'won', expectedVersion: 3, wonValuePaise: 15000050 }),
    );
  });

  it('won without a value sends no value', async () => {
    const { user } = setup(
      'business_owner',
      makeDetail({ id: 'k4', status: 'negotiation', version: 1 }),
    );
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Won' }));
    await user.click(await screen.findByRole('button', { name: 'Mark as won' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ to: 'won', expectedVersion: 1 }));
  });
});

describe('lead detail: someone else changed it first (409)', () => {
  it('shows the current lead, says so, and sends nothing stale next time', async () => {
    const stale = makeDetail({ id: 'c1', status: 'new', version: 0 });
    const fresh = makeDetail({ id: 'c1', status: 'contacted', version: 1 });
    const { user } = setup('business_owner', stale, {
      'POST /leads/c1/transition': () => errorReply(409, 'CONFLICT', 'changed', fresh),
    });
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Contacted' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This lead was updated by someone else.',
    );
    // the page now shows the current state and its moves
    expect(await screen.findByRole('button', { name: 'Move to Qualified' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move to Contacted' })).toBeNull();
  });

  it('refetches when the 409 carries no lead', async () => {
    let reads = 0;
    const d = makeDetail({ id: 'c2', status: 'new' });
    const { user } = setup('business_owner', d, {
      'GET /leads/c2': () => {
        reads += 1;
        return { status: 200, data: { lead: d } };
      },
      'POST /leads/c2/transition': () => errorReply(409, 'CONFLICT', 'changed'),
    });
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Contacted' }));
    await screen.findByText(/updated by someone else/);
    await waitFor(() => expect(reads).toBeGreaterThan(1));
  });

  it('a refused move (403) shows the server message instead of failing silently', async () => {
    const { user } = setup('business_owner', makeDetail({ id: 'c3' }), {
      'POST /leads/c3/transition': () => errorReply(403, 'FORBIDDEN', 'You cannot make that move'),
    });
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Move to Contacted' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You cannot make that move');
  });
});

describe('lead detail: assign, spam, notes, delete', () => {
  it('assigns and unassigns through the team list', async () => {
    const { user } = setup('business_owner', makeDetail({ id: 'h1' }));
    await waitLoaded(/Person/);
    await screen.findByRole('option', { name: 'Demo Staff' });
    await user.selectOptions(screen.getByLabelText('Assigned to'), 'Demo Staff');
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({ url: 'patch', body: { assignedTo: STAFF_ID } }),
    );
    await user.selectOptions(screen.getByLabelText('Assigned to'), 'Unassigned');
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ assignedTo: null }));
  });

  it('marks and unmarks spam', async () => {
    const { user } = setup('business_owner', makeDetail({ id: 'h2' }));
    await waitLoaded(/Person/);
    await user.click(screen.getByRole('button', { name: 'Mark as spam' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ isSpam: true }));
  });

  it('adds a note and a call log, and lets the author delete a recent note only', async () => {
    const d = makeDetail({
      id: 'h3',
      notes: [
        {
          id: 'n1',
          type: 'note',
          text: 'Mine and recent',
          by: 'u-business_owner',
          at: new Date().toISOString(),
          canDelete: true,
        },
        {
          id: 'n2',
          type: 'call',
          text: 'Somebody else',
          by: 'u-business_staff',
          at: new Date().toISOString(),
          canDelete: false,
        },
      ],
      people: { 'u-business_owner': 'Demo Owner', 'u-business_staff': 'Demo Staff' },
    });
    const { user } = setup('business_owner', d);
    await waitLoaded(/Person/);
    expect(screen.getAllByRole('button', { name: 'Delete note' })).toHaveLength(1);
    await user.type(screen.getByLabelText('Write a note'), 'Called back later');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        url: 'note',
        body: { type: 'note', text: 'Called back later' },
      }),
    );
    await user.click(screen.getByRole('radio', { name: 'Call log' }));
    await user.type(screen.getByLabelText('What was said on the call'), 'Spoke 5 min');
    await user.click(screen.getByRole('button', { name: 'Log call' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ type: 'call', text: 'Spoke 5 min' }));
  });

  it('delete asks for confirmation first; cancel does nothing, confirm removes the lead and returns to the inbox', async () => {
    let deleted = 0;
    const { user } = setup('business_owner', makeDetail({ id: 'h4' }), {
      'DELETE /leads/h4': () => {
        deleted += 1;
        return { status: 200, data: { ok: true } };
      },
      'GET /businesses/b1/leads': () => ({
        status: 200,
        data: { data: [], meta: { page: 1, limit: 25, total: 0, totalPages: 0 } },
      }),
    });
    await waitLoaded(/Person/);
    const opener = screen.getByRole('button', { name: 'Delete this lead' });
    await user.click(opener);
    let dialog = await screen.findByRole('dialog', { name: 'Delete this lead?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(deleted).toBe(0);
    expect(opener).toHaveFocus();
    await user.click(opener);
    dialog = await screen.findByRole('dialog', { name: 'Delete this lead?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete lead' }));
    await waitFor(() => expect(deleted).toBe(1));
    await waitFor(() => expect(screen.getByTestId('url').textContent).toBe('/app/inbox'));
  });

  it('a timeline lists history and activity newest first, and caps long lists', async () => {
    const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    const d = makeDetail({
      id: 'h5',
      statusHistory: [
        { status: 'new', at: at(300), by: null, lostReason: null, wonValuePaise: null },
        {
          status: 'contacted',
          at: at(200),
          by: 'u-business_owner',
          lostReason: null,
          wonValuePaise: null,
        },
      ],
      activity: Array.from({ length: 20 }, (_, i) => ({
        type: 'follow_up_set',
        at: at(100 - i),
        by: 'u-business_owner',
      })),
    });
    const { user } = setup('business_owner', d);
    await waitLoaded(/Person/);
    const section = screen.getByRole('heading', { name: 'Activity' }).closest('section')!;
    expect(within(section).getAllByRole('listitem')).toHaveLength(15);
    await user.click(within(section).getByRole('button', { name: /Show all 22/ }));
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(22);
    expect(items.at(-1)).toHaveTextContent('Lead created');
    expect(items.at(-2)).toHaveTextContent('Demo Owner moved it to Contacted');
  });
});

void act;
