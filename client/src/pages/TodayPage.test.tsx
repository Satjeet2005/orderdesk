import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { errorReply, makeLead, makeUser, sessionFor } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const awaiting = (name: string, h: number, over: Record<string, unknown> = {}) => ({
  ...makeLead({
    contact: { name, phone: '+919876543210', phoneRaw: null, email: null, isDemo: false },
    createdAt: hoursAgo(h),
    version: 2,
    ...over,
  }),
  awaitingForMs: h * 3_600_000,
});

let sent: { url: string; body: Record<string, unknown> }[];
function setup(today: object, extra: Record<string, FakeHandler> = {}) {
  sent = [];
  installFakeApi({
    ...sessionFor(makeUser('business_staff')),
    'GET /businesses/b1/leads/today': () => ({ status: 200, data: today }),
    ...extra,
  });
  return { ...renderApp('/app/today'), user: userEvent.setup() };
}
const payload = (aw: unknown[], due: unknown[] = [], total?: number) => ({
  asOf: new Date().toISOString(),
  awaitingReply: { total: total ?? aw.length, data: aw },
  followUpsDue: { total: due.length, data: due },
});

describe('Today', () => {
  it('splits waiting leads into past-the-target (over 1 h) and the rest, oldest first, with ages', async () => {
    setup(payload([awaiting('Old One', 30), awaiting('Mid One', 5), awaiting('Fresh One', 0.2)]));
    const overdue = (
      await screen.findByRole('heading', { name: /Past the first-response target \(2\)/ })
    ).closest('section')!;
    expect(
      within(overdue)
        .getAllByRole('link')
        .filter((a) => a.getAttribute('href')?.includes('/leads/'))
        .map((a) => a.textContent),
    ).toEqual(['Old One', 'Mid One']);
    expect(within(overdue).getByText(/Waiting 1 d 6 h for a first reply/)).toBeInTheDocument();
    const rest = screen
      .getByRole('heading', { name: /Awaiting first reply \(1\)/ })
      .closest('section')!;
    expect(within(rest).getByText('Fresh One')).toBeInTheDocument();
    expect(within(rest).getByText(/Waiting 12 min for a first reply/)).toBeInTheDocument();
  });

  it('one tap marks a lead contacted, with its version, and says so', async () => {
    const { user } = setup(payload([awaiting('Asha', 3, { id: 'l1' })]), {
      'POST /leads/l1/transition': (config) => {
        sent.push({ url: 'transition', body: JSON.parse(String(config.data)) });
        return {
          status: 200,
          data: {
            lead: {
              ...makeLead({
                id: 'l1',
                contact: { name: 'Asha', phone: null, phoneRaw: null, email: null, isDemo: false },
              }),
            },
          },
        };
      },
    });
    const button = await screen.findByRole('button', { name: 'Mark contacted' });
    await user.click(button);
    await waitFor(() =>
      expect(sent[0]!.body).toMatchObject({ to: 'contacted', expectedVersion: 2 }),
    );
    expect((await screen.findAllByText('Asha marked as contacted.')).length).toBeGreaterThan(0);
  });

  it('a 409 on that tap explains and refreshes instead of failing silently', async () => {
    const { user } = setup(payload([awaiting('Asha', 3, { id: 'l2' })]), {
      'POST /leads/l2/transition': () => errorReply(409, 'CONFLICT', 'changed'),
    });
    await screen.findByText('Asha');
    await user.click(screen.getByRole('button', { name: 'Mark contacted' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/updated by someone else/);
  });

  it('offers Call and WhatsApp for real numbers, disabled with a tag for demo numbers', async () => {
    setup(
      payload([
        awaiting('Real Person', 2),
        awaiting('Demo Person', 4, {
          contact: {
            name: 'Demo Person',
            phone: '+910000012345',
            phoneRaw: null,
            email: null,
            isDemo: true,
          },
        }),
      ]),
    );
    const real = (await screen.findByText('Real Person')).closest('li')!;
    expect(within(real).getByRole('link', { name: 'Call' })).toHaveAttribute(
      'href',
      'tel:+919876543210',
    );
    const demo = screen.getByText('Demo Person').closest('li')!;
    expect(within(demo).getByRole('button', { name: 'Call' })).toBeDisabled();
    expect(within(demo).getAllByText('Demo number').length).toBeGreaterThan(0);
  });

  it('follow-ups due: Done clears it, Snooze sets tomorrow 10:00 local', async () => {
    const due = makeLead({
      id: 'f1',
      status: 'contacted',
      nextFollowUpAt: hoursAgo(5),
      contact: {
        name: 'Follow Me',
        phone: '+919876543210',
        phoneRaw: null,
        email: null,
        isDemo: false,
      },
    });
    const { user } = setup(payload([], [due]), {
      'PATCH /leads/f1': (config) => {
        sent.push({ url: 'patch', body: JSON.parse(String(config.data)) });
        return { status: 200, data: { lead: { ...due, contact: due.contact } } };
      },
    });
    await screen.findByRole('heading', { name: /Follow-ups due \(1\)/ });
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ nextFollowUpAt: null }));
    expect(
      (await screen.findAllByText('Follow-up for Follow Me marked done.')).length,
    ).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Snooze to tomorrow 10:00' }));
    await waitFor(() => expect(sent.at(-1)!.body.nextFollowUpAt).toEqual(expect.any(String)));
    const next = new Date(String(sent.at(-1)!.body.nextFollowUpAt));
    expect(next.getHours()).toBe(10);
    expect(next.getMinutes()).toBe(0);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(next.getTime() - Date.now()).toBeLessThan(2 * 86_400_000);
  });

  it('says when nothing is waiting, and when the queue is longer than what is shown', async () => {
    setup(payload([], []));
    expect(await screen.findByText('Nothing is overdue.')).toBeInTheDocument();
    expect(screen.getByText('No new leads are waiting.')).toBeInTheDocument();
    expect(screen.getByText('No follow-ups are due.')).toBeInTheDocument();
  });

  it('notes the cap when there are more than the server returned', async () => {
    setup(payload([awaiting('Only', 0.1)], [], 340));
    expect(await screen.findByText(/Showing the oldest 1 of 340/)).toBeInTheDocument();
  });
});
