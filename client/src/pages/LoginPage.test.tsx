import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetSessionRestore } from '../features/auth/session';
import { clearAccessToken } from '../lib/tokenStore';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { renderAuthPages } from '../test/renderAuthPages';
import type { Role, User } from '../types/api';

const EMAIL: Record<Role, string> = {
  agency_admin: 'admin@jawab.demo',
  business_owner: 'owner@jawab.demo',
  business_staff: 'staff@jawab.demo',
};
const makeUser = (role: Role = 'business_owner'): User => ({
  id: 'u1',
  name: `Demo ${role}`,
  email: EMAIL[role],
  role,
  agencyId: 'a1',
  businessId: role === 'agency_admin' ? null : 'b1',
  mustChangePassword: false,
  isDemoAccount: true,
});
const errorBody = (code: string, message: string, details?: unknown) => ({
  error: { code, message, details },
});
const unauthorized = { status: 401, data: errorBody('UNAUTHENTICATED', 'no session') };
const loginOk =
  (role: Role = 'business_owner'): FakeHandler =>
  () => ({
    status: 200,
    data: { user: makeUser(role), accessToken: 'tok' },
  });

beforeEach(() => {
  resetSessionRestore();
  clearAccessToken();
});

async function setup(
  entry: Parameters<typeof renderAuthPages>[0] = '/login',
  handlers: Record<string, FakeHandler> = {},
) {
  const api = installFakeApi({ 'POST /auth/refresh': () => unauthorized, ...handlers });
  const user = userEvent.setup();
  renderAuthPages(entry);
  await screen.findByRole('heading', { name: 'Log in' });
  return { api, user };
}

const email = () => screen.getByLabelText('Email');
const password = () => screen.getByLabelText('Password');
const submit = () => screen.getByRole('button', { name: /^log in$/i });
const toastRegion = () => screen.getByRole('status');

async function fillAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  e = 'pat@example.com',
  p = 'Secret123',
) {
  await user.type(email(), e);
  await user.type(password(), p);
  await user.click(submit());
}

describe('LoginPage: structure and accessibility', () => {
  it('has visible labels and the right autocomplete values', async () => {
    await setup();
    expect(email()).toHaveAttribute('autocomplete', 'email');
    expect(email()).toHaveAttribute('type', 'email');
    expect(password()).toHaveAttribute('autocomplete', 'current-password');
  });

  it('show/hide password is a real button that toggles the field without submitting', async () => {
    const { api, user } = await setup();
    expect(password()).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password()).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password()).toHaveAttribute('type', 'password');
    expect(api.count('POST /auth/login')).toBe(0);
  });

  it('shows a loading state (not the form) while the session is being restored', async () => {
    installFakeApi({ 'POST /auth/refresh': async () => unauthorized });
    renderAuthPages('/login');
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    await screen.findByLabelText('Email');
  });
});

describe('LoginPage: validation', () => {
  it('blocks an empty submit, marks fields invalid, links errors with aria-describedby, focuses the first', async () => {
    const { api, user } = await setup();
    expect(email()).toHaveAttribute('aria-invalid', 'false');

    await user.click(submit());

    expect(api.count('POST /auth/login')).toBe(0);
    expect(email()).toHaveAttribute('aria-invalid', 'true');
    expect(password()).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(email().getAttribute('aria-describedby')!)).toHaveTextContent(
      'Email is required',
    );
    expect(document.getElementById(password().getAttribute('aria-describedby')!)).toHaveTextContent(
      'Password is required',
    );
    expect(email()).toHaveFocus();
  });

  it('focuses the first INVALID field, not simply the first field', async () => {
    const { user } = await setup();
    await user.type(email(), 'pat@example.com');
    await user.click(submit());
    expect(password()).toHaveFocus();
  });

  it('rejects a malformed email and clears the error once it is fixed', async () => {
    const { user } = await setup();
    await user.type(email(), 'not-an-email');
    await user.type(password(), 'x');
    await user.click(submit());
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();

    await user.clear(email());
    await user.type(email(), 'pat@example.com');
    expect(screen.queryByText('Enter a valid email address')).not.toBeInTheDocument();
    expect(email()).toHaveAttribute('aria-invalid', 'false');
  });

  it('sends the email trimmed and lowercased', async () => {
    let body: unknown;
    const { user } = await setup('/login', {
      'POST /auth/login': (config) => {
        body = JSON.parse(config.data as string);
        return loginOk()(config);
      },
    });
    await fillAndSubmit(user, '  Pat@Example.COM ', 'Secret123');
    await screen.findByTestId('landed');
    expect(body).toEqual({ email: 'pat@example.com', password: 'Secret123' });
  });
});

describe('LoginPage: server errors', () => {
  it('401 shows ONE generic message with no field hint', async () => {
    const { user } = await setup('/login', {
      'POST /auth/login': () => ({
        status: 401,
        data: errorBody('UNAUTHENTICATED', 'Some server wording'),
      }),
    });
    await fillAndSubmit(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Invalid email or password$/);
    expect(email()).toHaveAttribute('aria-invalid', 'false');
    expect(password()).toHaveAttribute('aria-invalid', 'false');
    expect(toastRegion()).toBeEmptyDOMElement();
    expect(submit()).toBeEnabled();
  });

  it('a later successful attempt clears the old error', async () => {
    let attempts = 0;
    const { user } = await setup('/login', {
      'POST /auth/login': (config) =>
        ++attempts === 1
          ? { status: 401, data: errorBody('UNAUTHENTICATED', 'x') }
          : loginOk()(config),
    });
    await fillAndSubmit(user);
    await screen.findByRole('alert');
    await user.click(submit());
    await screen.findByTestId('landed');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a 5xx response shows an error toast, not a field error', async () => {
    const { user } = await setup('/login', {
      'POST /auth/login': () => ({
        status: 500,
        data: errorBody('INTERNAL', 'Internal server error'),
      }),
    });
    await fillAndSubmit(user);
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Error: Internal server error'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(email()).toHaveAttribute('aria-invalid', 'false');
  });

  it('a network failure shows an error toast', async () => {
    const { user } = await setup('/login', {
      'POST /auth/login': () => {
        throw new AxiosError('Network Error', 'ERR_NETWORK');
      },
    });
    await fillAndSubmit(user);
    await waitFor(() => expect(toastRegion()).toHaveTextContent(/cannot reach the server/i));
  });

  it('other 4xx (e.g. rate limited) show the server message in the form alert', async () => {
    const { user } = await setup('/login', {
      'POST /auth/login': () => ({
        status: 429,
        data: errorBody('RATE_LIMITED', 'Too many attempts, try again in a minute'),
      }),
    });
    await fillAndSubmit(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts, try again in a minute',
    );
  });

  it('server validation details are mapped to their fields and the first one is focused', async () => {
    const { user } = await setup('/login', {
      'POST /auth/login': () => ({
        status: 400,
        data: errorBody('VALIDATION_ERROR', 'Request validation failed', [
          { path: 'body.password', message: 'Password is too long' },
        ]),
      }),
    });
    await fillAndSubmit(user);
    await waitFor(() => expect(password()).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByText('Password is too long')).toBeInTheDocument();
    expect(password()).toHaveFocus();
    expect(email()).toHaveAttribute('aria-invalid', 'false');
  });
});

describe('LoginPage: submitting', () => {
  it('disables the button and shows progress while pending; a second submit does nothing', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { api, user } = await setup('/login', {
      'POST /auth/login': async (config) => {
        await gate;
        return loginOk()(config);
      },
    });
    await user.type(email(), 'pat@example.com');
    await user.type(password(), 'Secret123');
    await user.click(submit());

    const busy = await screen.findByRole('button', { name: /logging in/i });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');

    // Bypass the disabled button entirely (Enter key, scripted submit...).
    const form = busy.closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await user.click(busy);

    release();
    await screen.findByTestId('landed');
    expect(api.count('POST /auth/login')).toBe(1);
  });

  it('shows a success toast on login', async () => {
    const { user } = await setup('/login', { 'POST /auth/login': loginOk() });
    await fillAndSubmit(user);
    await screen.findByTestId('landed');
    expect(toastRegion()).toHaveTextContent('Success: Welcome back, Demo business_owner.');
  });
});

describe('LoginPage: demo accounts', () => {
  it('shows the three demo accounts and says the password is demo-only', async () => {
    await setup();
    for (const role of ['admin', 'owner', 'staff']) {
      expect(screen.getByRole('button', { name: `Fill ${role} account` })).toBeInTheDocument();
    }
    expect(screen.getByText('Demo@1234')).toBeInTheDocument();
    expect(screen.getByText(/demo only/i)).toBeInTheDocument();
  });

  it.each([
    ['admin', 'admin@jawab.demo'],
    ['owner', 'owner@jawab.demo'],
    ['staff', 'staff@jawab.demo'],
  ])('the %s button only FILLS the form and does not log in', async (role, expectedEmail) => {
    const { api, user } = await setup();
    await user.click(screen.getByRole('button', { name: `Fill ${role} account` }));

    expect(email()).toHaveValue(expectedEmail);
    expect(password()).toHaveValue('Demo@1234');
    expect(password()).toHaveAttribute('type', 'password');
    expect(api.count('POST /auth/login')).toBe(0);
    expect(screen.queryByTestId('landed')).not.toBeInTheDocument();
    expect(screen.getByText(/demo account filled in/i)).toBeInTheDocument();
  });

  it('after filling, a deliberate click on Log in sends those credentials', async () => {
    let body: unknown;
    const { user } = await setup('/login', {
      'POST /auth/login': (config) => {
        body = JSON.parse(config.data as string);
        return loginOk('business_staff')(config);
      },
    });
    await user.click(screen.getByRole('button', { name: 'Fill staff account' }));
    await user.click(submit());
    await screen.findByTestId('landed');
    expect(body).toEqual({ email: 'staff@jawab.demo', password: 'Demo@1234' });
  });
});

describe('LoginPage: redirects', () => {
  const from = (pathname: string, search = '') => ({
    pathname: '/login',
    state: { from: { pathname, search, hash: '' } },
  });

  it('goes back to the return-to location after login', async () => {
    const { user } = await setup(from('/app/inbox', '?page=2'), { 'POST /auth/login': loginOk() });
    await fillAndSubmit(user);
    expect(await screen.findByTestId('landed')).toHaveTextContent('/app/inbox?page=2');
  });

  it.each([
    ['agency_admin', '/app/agency'],
    ['business_owner', '/app/inbox'],
    ['business_staff', '/app/inbox'],
  ] as [Role, string][])('with no return-to, %s lands on %s', async (role, expected) => {
    const { user } = await setup('/login', { 'POST /auth/login': loginOk(role) });
    await fillAndSubmit(user);
    expect(await screen.findByTestId('landed')).toHaveTextContent(new RegExp(`^${expected}$`));
  });

  it.each([['//evil.com'], ['https://evil.com'], ['/\\evil.com'], ['javascript:alert(1)']])(
    'ignores the unsafe return-to %s and uses the role default',
    async (unsafe) => {
      const { user } = await setup(from(unsafe), { 'POST /auth/login': loginOk('business_owner') });
      await fillAndSubmit(user);
      expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/app\/inbox$/);
    },
  );

  it('redirects an already logged-in user away from /login (to the return-to, or the role default)', async () => {
    const restored = {
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
      'GET /auth/me': () => ({ status: 200, data: { user: makeUser('business_owner') } }),
    };
    installFakeApi(restored);
    renderAuthPages('/login');
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/app\/inbox$/);
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('an already logged-in user with a return-to goes there', async () => {
    installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
      'GET /auth/me': () => ({ status: 200, data: { user: makeUser('business_owner') } }),
    });
    renderAuthPages(from('/app/inbox'));
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/app\/inbox$/);
  });

  it('an already logged-in admin lands on /app/agency (their default)', async () => {
    installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
      'GET /auth/me': () => ({ status: 200, data: { user: makeUser('agency_admin') } }),
    });
    renderAuthPages('/login');
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/app\/agency$/);
  });
});
