import { AxiosError } from 'axios';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installFakeApi, delay, type FakeHandler } from '../test/fakeApi';
import { errorReply, makeLead, makeUser, sessionFor, TEAM } from '../test/leadFixtures';
import { renderApp } from '../test/renderApp';
import type { LeadSummary } from '../features/leads/types';
import type { Role } from '../types/api';

type Sent = { body: Record<string, unknown>; key: string };
let sent: Sent[];
let stored: LeadSummary[];

const reply = (): FakeHandler => (config) => {
  const body = JSON.parse(String(config.data));
  const key = String(config.headers['Idempotency-Key']);
  sent.push({ body, key });
  const lead = makeLead({
    id: `new${sent.length}`,
    source: 'manual',
    manualChannel: body.channel,
    contact: {
      name: body.contact.name,
      phone: '+919876543210',
      phoneRaw: null,
      email: null,
      isDemo: false,
    },
  });
  stored = [lead, ...stored];
  return { status: 201, data: { lead } };
};

function setup(role: Role = 'business_owner', post: FakeHandler = reply(), entry = '/app/inbox') {
  sent = [];
  stored = [
    makeLead({
      contact: {
        name: 'Existing Person',
        phone: '+919811100000',
        phoneRaw: null,
        email: null,
        isDemo: false,
      },
    }),
  ];
  const api = installFakeApi({
    ...sessionFor(makeUser(role)),
    'GET /businesses': () => ({
      status: 200,
      data: { data: [{ id: 'b1', name: 'Alpha', isArchived: false }], meta: {} },
    }),
    'GET /businesses/b1/team': () => ({ status: 200, data: { data: TEAM } }),
    'GET /businesses/b1/leads': () => ({
      status: 200,
      data: { data: stored, meta: { page: 1, limit: 25, total: stored.length, totalPages: 1 } },
    }),
    'POST /businesses/b1/leads': post,
  });
  return { api, ...renderApp(entry), user: userEvent.setup() };
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Add lead' }));
  return screen.findByRole('dialog', { name: 'Add a lead' });
}
async function fill(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  v: {
    name?: string;
    phone?: string;
    email?: string;
    channel?: string;
    budget?: string;
    timeline?: string;
    message?: string;
  } = {},
) {
  const d = within(dialog);
  const o = { name: 'Walk In', phone: '98765 43210', channel: 'walk_in', ...v };
  if (o.name) await user.type(d.getByLabelText(/^Name/), o.name);
  if (o.phone) await user.type(d.getByLabelText('Phone'), o.phone);
  if (o.email) await user.type(d.getByLabelText(/^Email/), o.email);
  if (o.channel) await user.selectOptions(d.getByLabelText(/How did they get in touch/), o.channel);
  if (o.budget) await user.type(d.getByLabelText(/^Budget/), o.budget);
  if (o.timeline)
    await user.selectOptions(d.getByLabelText(/When do they want to start/), o.timeline);
  if (o.message) await user.type(d.getByLabelText(/What did they ask for/), o.message);
}
const submit = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) =>
  user.click(within(dialog).getByRole('button', { name: 'Add lead' }));

describe('add lead: who sees it', () => {
  it.each(['business_staff', 'business_owner'] as const)(
    '%s sees the Add lead button',
    async (role) => {
      setup(role);
      expect(await screen.findByRole('button', { name: 'Add lead' })).toBeEnabled();
    },
  );

  it('an agency admin sees it once a business is chosen, and not before', async () => {
    setup('agency_admin', reply(), '/app/inbox?b=b1');
    expect(await screen.findByRole('button', { name: 'Add lead' })).toBeInTheDocument();
  });

  it('an agency admin with no business chosen has no button (nothing to add to)', async () => {
    setup('agency_admin', reply(), '/app/inbox');
    await screen.findByText(/Choose a business/);
    expect(screen.queryByRole('button', { name: 'Add lead' })).toBeNull();
  });
});

describe('add lead: success', () => {
  it('sends the documented body with one idempotency key, closes, confirms, and the lead is in the inbox without a refresh', async () => {
    const { user } = setup();
    await screen.findByText('Existing Person');
    const dialog = await openDialog(user);
    await fill(user, dialog, {
      email: 'walk@example.com',
      budget: '50 lakh',
      timeline: 'immediate',
      message: 'Came to the office',
    });
    await submit(user, dialog);

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      contact: { name: 'Walk In', phone: '98765 43210', email: 'walk@example.com' },
      message: 'Came to the office',
      channel: 'walk_in',
      budget: '50 lakh',
      timeline: 'immediate',
    });
    expect(sent[0]!.key).toMatch(/^[A-Za-z0-9_-]{8,64}$/);

    expect(screen.queryByRole('dialog')).toBeNull();
    const status = screen.getByText(/Lead added/).closest('[role="status"]') as HTMLElement;
    expect(status).toHaveTextContent('Lead added: Walk In.');
    expect(within(status).getByRole('link', { name: 'Walk In' })).toHaveAttribute(
      'href',
      '/app/leads/new1',
    );
    // the list refetched on its own: the new row is there, labelled with how it arrived
    const rows = await screen.findByRole('list', { name: 'Leads' });
    await waitFor(() => expect(within(rows).getByText('Walk In')).toBeInTheDocument());
    expect(rows).toHaveTextContent('Added by hand (Walk-in)');
    // focus goes back to the button that opened the dialog
    expect(screen.getByRole('button', { name: 'Add lead' })).toHaveFocus();
  });

  it('works with just a name, an email and a channel (no phone)', async () => {
    const { user } = setup();
    const dialog = await openDialog(user);
    await fill(user, dialog, { phone: '', email: 'only@example.com' });
    await submit(user, dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body.contact).toEqual({
      name: 'Walk In',
      phone: '',
      email: 'only@example.com',
    });
  });
});

describe('add lead: duplicate feedback', () => {
  it('says the lead was linked to an earlier enquiry and links to it', async () => {
    const { user } = setup('business_owner', () => ({
      status: 201,
      data: {
        lead: makeLead({
          id: 'dup2',
          source: 'manual',
          duplicateOf: 'orig1',
          contact: {
            name: 'Same Person',
            phone: '+919876543210',
            phoneRaw: null,
            email: null,
            isDemo: false,
          },
        }),
      },
    }));
    const dialog = await openDialog(user);
    await fill(user, dialog, { name: 'Same Person' });
    await submit(user, dialog);
    const status = await screen.findByText(/Linked to an earlier enquiry from the same contact\./);
    expect(status.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'See the earlier enquiry' })).toHaveAttribute(
      'href',
      '/app/leads/orig1',
    );
  });

  it('a plain new lead shows no duplicate message', async () => {
    const { user } = setup();
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    await screen.findByText(/Lead added/);
    expect(screen.queryByText(/earlier enquiry/)).toBeNull();
  });

  it('a replay (200) says it was already added instead of claiming a new lead', async () => {
    const { user } = setup('business_owner', () => ({
      status: 200,
      data: {
        lead: makeLead({
          id: 'same1',
          source: 'manual',
          contact: {
            name: 'Walk In',
            phone: '+919876543210',
            phoneRaw: null,
            email: null,
            isDemo: false,
          },
        }),
      },
    }));
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    expect(await screen.findByText(/That lead was already added/)).toBeInTheDocument();
  });
});

describe('add lead: checks before sending', () => {
  it('an empty form sends nothing, shows each problem next to its field and focuses the first', async () => {
    const { user } = setup();
    const dialog = await openDialog(user);
    await submit(user, dialog);
    const d = within(dialog);
    expect(d.getByText('Enter the name.')).toBeInTheDocument();
    expect(d.getByText(/Enter a phone number or an email address/)).toBeInTheDocument();
    expect(d.getByText('Choose how they got in touch.')).toBeInTheDocument();
    expect(d.getByLabelText(/^Name/)).toHaveFocus();
    expect(d.getByLabelText(/^Name/)).toHaveAttribute('aria-invalid', 'true');
    expect(d.getByLabelText(/^Name/)).toHaveAccessibleDescription('Enter the name.');
    expect(sent).toHaveLength(0);
  });

  it('a mistyped phone or email is caught by a simple check; the real check is the server', async () => {
    const { user } = setup();
    const dialog = await openDialog(user);
    await fill(user, dialog, { phone: 'call me', email: 'nope' });
    await submit(user, dialog);
    expect(within(dialog).getByText(/Enter a phone number, for example/)).toBeInTheDocument();
    expect(within(dialog).getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it('typing in a field clears its message', async () => {
    const { user } = setup();
    const dialog = await openDialog(user);
    await submit(user, dialog);
    await user.type(within(dialog).getByLabelText(/^Name/), 'A');
    expect(within(dialog).queryByText('Enter the name.')).toBeNull();
  });
});

describe('add lead: what the server says', () => {
  it('a 400 puts the server message on the right field, and the next press uses a NEW key', async () => {
    let calls = 0;
    const { user } = setup('business_owner', (config) => {
      calls += 1;
      sent.push({
        body: JSON.parse(String(config.data)),
        key: String(config.headers['Idempotency-Key']),
      });
      return errorReply(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { path: 'body.contact.phone', message: 'Enter a valid phone number or an email address' },
      ]);
    });
    const dialog = await openDialog(user);
    await fill(user, dialog, { phone: '12345678' }); // passes the simple check, fails on the server
    await submit(user, dialog);
    expect(
      await within(dialog).findByText('Enter a valid phone number or an email address'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Please fix the highlighted fields.',
    );
    expect(within(dialog).getByLabelText('Phone')).toHaveFocus();
    await submit(user, dialog);
    await waitFor(() => expect(calls).toBe(2));
    expect(sent[1]!.key).not.toBe(sent[0]!.key);
  });

  it.each([
    [403, 'FORBIDDEN', /do not have permission/],
    [404, 'NOT_FOUND', /could not be found/],
    [409, 'CONFLICT', /archived/],
    [429, 'RATE_LIMITED', /Too many requests/],
  ])('a %i is explained in plain words and keeps what was typed', async (status, code, text) => {
    const { user } = setup('business_owner', () => errorReply(status, code, 'raw server text'));
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(text);
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Walk In');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('after a lost answer (network error) the retry reuses the SAME key; the server then recognises it', async () => {
    let n = 0;
    const { user } = setup('business_owner', (config) => {
      n += 1;
      sent.push({
        body: JSON.parse(String(config.data)),
        key: String(config.headers['Idempotency-Key']),
      });
      if (n === 1) throw new AxiosError('Network Error', 'ERR_NETWORK', config);
      return {
        status: 200,
        data: {
          lead: makeLead({
            id: 'orig',
            source: 'manual',
            contact: {
              name: 'Walk In',
              phone: '+919876543210',
              phoneRaw: null,
              email: null,
              isDemo: false,
            },
          }),
        },
      };
    });
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /may not have been saved.*will not create a second one/,
    );
    await submit(user, dialog);
    expect(await screen.findByText(/That lead was already added/)).toBeInTheDocument();
    expect(sent[1]!.key).toBe(sent[0]!.key);
  });
});

describe('add lead: double submit', () => {
  it('Enter pressed twice and a double click send ONE request', async () => {
    let n = 0;
    const { user } = setup('business_owner', async (config) => {
      n += 1;
      await delay(80);
      return reply()(config);
    });
    const dialog = await openDialog(user);
    await fill(user, dialog);
    const button = within(dialog).getByRole('button', { name: 'Add lead' });
    await user.dblClick(button);
    await user.type(within(dialog).getByLabelText(/^Name/), '{Enter}{Enter}');
    await screen.findByText(/Lead added/);
    expect(n).toBe(1);
  });
});

describe('add lead: submit guard', () => {
  it('two submit events in a row (Enter key, a script) still send ONE request, whatever the button looks like', async () => {
    let n = 0;
    const { user } = setup('business_owner', async (config) => {
      n += 1;
      await delay(80);
      return reply()(config);
    });
    const dialog = await openDialog(user);
    await fill(user, dialog);
    const form = dialog.querySelector('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form); // the button is disabled by now, but a submit event does not care
    await screen.findByText(/Lead added/);
    expect(n).toBe(1);
    expect(sent).toHaveLength(1);
  });
});

describe('add lead: pending state', () => {
  it('while sending, the button says so and is disabled', async () => {
    const { user } = setup('business_owner', async (config) => {
      await delay(120);
      return reply()(config);
    });
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    const busy = await within(dialog).findByRole('button', { name: 'Adding…' });
    expect(busy).toBeDisabled();
    await screen.findByText(/Lead added/);
  });
});

describe('add lead: dialog behaviour', () => {
  it('Escape closes it and focus returns to the button', async () => {
    const { user } = setup();
    const opener = await screen.findByRole('button', { name: 'Add lead' });
    await openDialog(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
    expect(sent).toHaveLength(0);
  });

  it('every control has a label and the required ones are marked', async () => {
    const { user } = setup();
    const dialog = await openDialog(user);
    const d = within(dialog);
    for (const name of [
      /^Name/,
      'Phone',
      /^Email/,
      /How did they get in touch/,
      /^Budget/,
      /When do they want to start/,
      /What did they ask for/,
    ]) {
      expect(d.getByLabelText(name)).toBeInTheDocument();
    }
    expect(d.getByLabelText(/How did they get in touch/)).toBeRequired();
    const channelOptions = within(d.getByLabelText(/How did they get in touch/))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(channelOptions).toEqual(['Choose…', 'Phone call', 'Walk-in', 'WhatsApp', 'Other']);
  });
});

describe('add lead: cache is per business', () => {
  it('a new lead refreshes THIS business only; another business cached lists are left alone', async () => {
    const { user, queryClient } = setup();
    await screen.findByText('Existing Person');
    queryClient.setQueryData(['leads', 'b2', 'list', 'x'], { pages: [] });
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    await screen.findByText(/Lead added/);
    const other = queryClient.getQueryCache().find({ queryKey: ['leads', 'b2', 'list', 'x'] });
    expect(other?.state.isInvalidated).toBe(false);
    const mine = queryClient.getQueryCache().findAll({ queryKey: ['leads', 'b1', 'list'] });
    expect(mine.length).toBeGreaterThan(0);
    expect(sent).toHaveLength(1);
  });

  it('the POST goes to the selected business', async () => {
    const { user, api } = setup();
    const dialog = await openDialog(user);
    await fill(user, dialog);
    await submit(user, dialog);
    await screen.findByText(/Lead added/);
    expect(api.count('POST /businesses/b1/leads')).toBe(1);
  });
});
