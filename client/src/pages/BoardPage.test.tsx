import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, type FakeHandler, delay } from '../test/fakeApi';
import { errorReply, makeLead, makeUser, paramsOf, sessionFor } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { LeadStatus, LeadSummary } from '../features/leads/types';
import type { Role } from '../types/api';

let columns: Record<string, LeadSummary[]>;
let totals: Record<string, number>;
let requests: { status: string; page: string; limit: string }[];
let sent: Record<string, unknown>[];
let refetchDelayMs = 0; // set AFTER the first load to hold back the refetch that follows an error

const lead = (id: string, name: string, status: LeadStatus, role: Role = 'business_owner') =>
  makeLead(
    {
      id,
      status,
      version: 1,
      contact: { name, phone: '+919876543210', phoneRaw: null, email: null, isDemo: false },
    },
    role,
  );

function setup(role: Role = 'business_owner', extra: Record<string, FakeHandler> = {}) {
  requests = [];
  sent = [];
  refetchDelayMs = 0;
  installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /businesses/b1/leads': async (config) => {
      if (refetchDelayMs) await delay(refetchDelayMs);
      const p = paramsOf(config);
      const status = p.get('status')!;
      requests.push({ status, page: p.get('page')!, limit: p.get('limit')! });
      const all = columns[status] ?? [];
      const limit = Number(p.get('limit'));
      const page = Number(p.get('page'));
      return {
        status: 200,
        data: {
          data: all.slice((page - 1) * limit, page * limit),
          meta: { page, limit, total: totals[status] ?? all.length, totalPages: 1 },
        },
      };
    },
    ...extra,
  });
  return { ...renderApp('/app/board'), user: userEvent.setup() };
}
const col = (status: string) =>
  document.querySelector<HTMLElement>(`section[data-status="${status}"]`)!;
const okTransition =
  (id: string, name = 'x'): FakeHandler =>
  (config) => {
    sent.push(JSON.parse(String(config.data)));
    return { status: 200, data: { lead: lead(id, name, 'contacted') } };
  };

describe('board: columns', () => {
  it('has one column per status with counts, and loads only 10 per column', async () => {
    columns = {
      new: Array.from({ length: 10 }, (_, i) => lead(`n${i}`, `New ${i}`, 'new')),
      contacted: [lead('c1', 'Con One', 'contacted')],
    };
    totals = { new: 240, contacted: 1 };
    setup();
    await screen.findByText('New 0');
    for (const s of ['new', 'contacted', 'qualified', 'visit', 'negotiation', 'won', 'lost'])
      expect(col(s)).not.toBeNull();
    expect(within(col('new')).getByRole('heading')).toHaveTextContent('New (240)');
    expect(within(col('contacted')).getByRole('heading')).toHaveTextContent('Contacted (1)');
    expect(requests.every((r) => r.limit === '10' && r.page === '1')).toBe(true);
    expect(requests).toHaveLength(7); // one request per column, nothing unbounded
  });

  it('pages a column on request only', async () => {
    columns = { new: Array.from({ length: 12 }, (_, i) => lead(`n${i}`, `New ${i}`, 'new')) };
    totals = { new: 12 };
    const { user } = setup();
    await screen.findByText('New 0');
    expect(within(col('new')).queryByText('New 11')).toBeNull();
    await user.click(within(col('new')).getByRole('button', { name: 'Load more New' }));
    expect(await within(col('new')).findByText('New 11')).toBeInTheDocument();
    expect(requests.filter((r) => r.status === 'new').map((r) => r.page)).toEqual(['1', '2']);
  });
});

describe('board: moving with the menu', () => {
  it('"Move to…" lists only the moves the server allowed; illegal moves are not offered', async () => {
    columns = { visit: [lead('v1', 'Vee', 'visit')] };
    totals = {};
    const { user } = setup();
    await screen.findByText('Vee');
    await user.click(screen.getByRole('button', { name: 'Move Vee to…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move Vee' });
    const options = within(dialog)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(options).toEqual(['Move to Negotiation', 'Move to Won', 'Move to Lost', 'Cancel']);
    expect(options).not.toContain('Move to New');
  });

  it('a plain move happens at once (optimistic), sends the version, and is announced', async () => {
    columns = { new: [lead('a1', 'Ann', 'new')], contacted: [] };
    totals = { new: 1, contacted: 0 };
    const { user } = setup('business_owner', {
      'POST /leads/a1/transition': async (config) => {
        await delay(120);
        return okTransition('a1', 'Ann')(config);
      },
    });
    await screen.findByText('Ann');
    await user.click(screen.getByRole('button', { name: 'Move Ann to…' }));
    await user.click(await screen.findByRole('button', { name: 'Move to Contacted' }));
    // optimistic: already in the new column while the server is still thinking
    await waitFor(() => expect(within(col('contacted')).getByText('Ann')).toBeInTheDocument());
    expect(within(col('new')).queryByText('Ann')).toBeNull();
    expect(within(col('contacted')).getByRole('heading')).toHaveTextContent('Contacted (1)');
    await waitFor(() => expect(sent[0]).toEqual({ to: 'contacted', expectedVersion: 1 }));
    expect(
      (await screen.findAllByText('Ann moved to Contacted.', {}, { timeout: 2000 })).length,
    ).toBeGreaterThan(0);
  });

  it('lost opens the reason dialog first; the move waits for the reason', async () => {
    columns = { contacted: [lead('c9', 'Cee', 'contacted')] };
    totals = {};
    const { user } = setup('business_owner', { 'POST /leads/c9/transition': okTransition('c9') });
    await screen.findByText('Cee');
    await user.click(screen.getByRole('button', { name: 'Move Cee to…' }));
    await user.click(await screen.findByRole('button', { name: 'Move to Lost' }));
    const dialog = await screen.findByRole('dialog', { name: 'Why was this lead lost?' });
    expect(sent).toHaveLength(0);
    await user.click(within(dialog).getByRole('radio', { name: 'Bought elsewhere' }));
    await user.click(within(dialog).getByRole('button', { name: 'Mark as lost' }));
    await waitFor(() =>
      expect(sent[0]).toEqual({ to: 'lost', expectedVersion: 1, lostReason: 'bought_elsewhere' }),
    );
  });

  it('won asks for an optional value and sends it as paise', async () => {
    columns = { negotiation: [lead('w1', 'Win', 'negotiation')] };
    totals = {};
    const { user } = setup('business_owner', { 'POST /leads/w1/transition': okTransition('w1') });
    await screen.findByText('Win');
    await user.click(screen.getByRole('button', { name: 'Move Win to…' }));
    await user.click(await screen.findByRole('button', { name: 'Move to Won' }));
    await user.type(await screen.findByLabelText(/Deal value/), '2,50,000');
    await user.click(screen.getByRole('button', { name: 'Mark as won' }));
    await waitFor(() =>
      expect(sent[0]).toEqual({ to: 'won', expectedVersion: 1, wonValuePaise: 25_000_000 }),
    );
  });

  it('staff are not offered a reopen, and a lost card has no menu at all', async () => {
    columns = { lost: [lead('x1', 'Gone', 'lost', 'business_staff')] };
    totals = {};
    setup('business_staff');
    await screen.findByText('Gone');
    expect(screen.queryByRole('button', { name: /Move Gone to/ })).toBeNull();
    expect(within(col('lost')).queryByRole('button', { name: /reopen/i })).toBeNull();
  });
});

describe('board: failures roll back', () => {
  it('a 409 puts the card back exactly, explains, and refetches the truth', async () => {
    columns = { new: [lead('r1', 'Rolla', 'new')], contacted: [] };
    totals = { new: 1, contacted: 0 };
    const { user } = setup('business_owner', {
      'POST /leads/r1/transition': async () => {
        await delay(80);
        return errorReply(409, 'CONFLICT', 'changed');
      },
    });
    await screen.findByText('Rolla');
    refetchDelayMs = 1500; // the refetch after the error must NOT be what puts the card back
    await user.click(screen.getByRole('button', { name: 'Move Rolla to…' }));
    await user.click(await screen.findByRole('button', { name: 'Move to Contacted' }));
    const alert = await screen.findByRole('alert', {}, { timeout: 2000 });
    expect(alert).toHaveTextContent(/Rolla was updated by someone else, so the move was undone/);
    // no waitFor: at the moment the message appears the rollback itself must already have happened
    expect(within(col('new')).getByText('Rolla')).toBeInTheDocument();
    expect(within(col('contacted')).queryByText('Rolla')).toBeNull();
    expect(within(col('new')).getByRole('heading')).toHaveTextContent('New (1)');
    expect(within(col('contacted')).getByRole('heading')).toHaveTextContent('Contacted (0)');
    await waitFor(
      () => expect(requests.filter((r) => r.status === 'new').length).toBeGreaterThan(1), // refetched
      { timeout: 4000 },
    );
  });

  it('a 403 rolls back with a clear message', async () => {
    columns = { new: [lead('r2', 'Forby', 'new')] };
    totals = { new: 1 };
    const { user } = setup('business_owner', {
      'POST /leads/r2/transition': () => errorReply(403, 'FORBIDDEN', 'no'),
    });
    await screen.findByText('Forby');
    refetchDelayMs = 1500;
    await user.click(screen.getByRole('button', { name: 'Move Forby to…' }));
    await user.click(await screen.findByRole('button', { name: 'Move to Contacted' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You are not allowed to make that move, so it was undone.',
    );
    expect(within(col('new')).getByText('Forby')).toBeInTheDocument(); // rolled back, not refetched
    expect(within(col('contacted')).queryByText('Forby')).toBeNull();
  });
});

describe('board: drag and drop', () => {
  it('only legal columns accept a drop; dropping on one moves the card', async () => {
    columns = { new: [lead('d1', 'Dragon', 'new')], contacted: [] };
    totals = { new: 1, contacted: 0 };
    setup('business_owner', { 'POST /leads/d1/transition': okTransition('d1') });
    const card = (await screen.findByText('Dragon')).closest('li')!;
    expect(card).toHaveAttribute('draggable', 'true');
    fireEvent.dragStart(card, { dataTransfer: { setData: () => {} } });
    await waitFor(() =>
      expect(within(col('contacted')).getByText('Drop here to move')).toBeInTheDocument(),
    );
    expect(within(col('won')).queryByText('Drop here to move')).toBeNull(); // illegal target
    expect(within(col('qualified')).queryByText('Drop here to move')).toBeNull();
    // an illegal drop does nothing
    fireEvent.drop(col('won'));
    expect(sent).toHaveLength(0);
    fireEvent.drop(col('contacted'));
    await waitFor(() => expect(sent[0]).toEqual({ to: 'contacted', expectedVersion: 1 }));
  });

  it('dropping on Lost still asks for the reason', async () => {
    columns = { new: [lead('d2', 'Dropper', 'new')] };
    totals = { new: 1 };
    setup('business_owner', { 'POST /leads/d2/transition': okTransition('d2') });
    const card = (await screen.findByText('Dropper')).closest('li')!;
    fireEvent.dragStart(card, { dataTransfer: { setData: () => {} } });
    await waitFor(() =>
      expect(within(col('lost')).getByText('Drop here to move')).toBeInTheDocument(),
    );
    fireEvent.drop(col('lost'));
    expect(
      await screen.findByRole('dialog', { name: 'Why was this lead lost?' }),
    ).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it('on touch screens (no drag) everything is still reachable through the menu', async () => {
    columns = { new: [lead('t1', 'Toucher', 'new')] };
    totals = { new: 1 };
    setup();
    await screen.findByText('Toucher');
    expect(screen.getByRole('button', { name: 'Move Toucher to…' })).toBeVisible();
  });
});

describe('board: phones show one column at a time', () => {
  it('has column buttons with pressed state', async () => {
    columns = {};
    totals = {};
    const { user } = setup();
    await screen.findByRole('group', { name: 'Choose a column' });
    const won = screen.getByRole('button', { name: 'Won' });
    expect(won).toHaveAttribute('aria-pressed', 'false');
    await user.click(won);
    expect(won).toHaveAttribute('aria-pressed', 'true');
    expect(col('won').className).toContain('block');
    expect(col('new').className).toContain('hidden');
  });
});

void act;
