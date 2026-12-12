import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetSessionRestore } from '../features/auth/session';
import { clearAccessToken } from '../lib/tokenStore';
import { installFakeApi, type FakeHandler } from '../test/fakeApi';
import { renderAuthPages } from '../test/renderAuthPages';
import type { User } from '../types/api';

const created: User = { id: 'u9', name: 'Asha Rao', email: 'asha@example.com', role: 'customer' };
const errorBody = (code: string, message: string, details?: unknown) => ({
  error: { code, message, details },
});
const unauthorized = { status: 401, data: errorBody('UNAUTHENTICATED', 'no session') };
const registerOk: FakeHandler = () => ({
  status: 201,
  data: { user: created, accessToken: 'tok' },
});

beforeEach(() => {
  resetSessionRestore();
  clearAccessToken();
});

async function setup(
  entry: Parameters<typeof renderAuthPages>[0] = '/register',
  handlers: Record<string, FakeHandler> = {},
) {
  const api = installFakeApi({ 'POST /auth/refresh': () => unauthorized, ...handlers });
  const user = userEvent.setup();
  renderAuthPages(entry);
  await screen.findByRole('heading', { name: 'Create an account' });
  return { api, user };
}

const name = () => screen.getByLabelText('Name');
const email = () => screen.getByLabelText('Email');
const password = () => screen.getByLabelText('Password');
const submit = () => screen.getByRole('button', { name: /^create account$/i });
const toastRegion = () => screen.getByRole('status');

async function fillAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  n = 'Asha Rao',
  e = 'asha@example.com',
  p = 'Passw0rd123',
) {
  await user.type(name(), n);
  await user.type(email(), e);
  await user.type(password(), p);
  await user.click(submit());
}

describe('RegisterPage: structure and accessibility', () => {
  it('has labelled fields with the right autocomplete values and a linked password hint', async () => {
    await setup();
    expect(name()).toHaveAttribute('autocomplete', 'name');
    expect(email()).toHaveAttribute('autocomplete', 'email');
    expect(password()).toHaveAttribute('autocomplete', 'new-password');
    const describedBy = password().getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)).toHaveTextContent(/at least 8 characters/i);
  });
});

describe('RegisterPage: validation', () => {
  it('blocks an empty submit, flags every field, and focuses the first invalid one', async () => {
    const { api, user } = await setup();
    await user.click(submit());
    expect(api.count('POST /auth/register')).toBe(0);
    for (const field of [name(), email(), password()]) {
      expect(field).toHaveAttribute('aria-invalid', 'true');
    }
    expect(name()).toHaveFocus();
  });

  it('validates the name length', async () => {
    const { user } = await setup();
    await user.type(name(), 'A');
    await user.type(email(), 'asha@example.com');
    await user.type(password(), 'Passw0rd123');
    await user.click(submit());
    expect(screen.getByText('Name must be at least 2 characters')).toBeInTheDocument();
    expect(name()).toHaveFocus();
  });

  it.each([
    ['short1', 'Password must be at least 8 characters'],
    ['abcdefgh', 'Password must contain a number'],
    ['12345678', 'Password must contain a letter'],
  ])('rejects the password "%s"', async (pw, message) => {
    const { api, user } = await setup();
    await fillAndSubmit(user, 'Asha Rao', 'asha@example.com', pw);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(password()).toHaveAttribute('aria-invalid', 'true');
    expect(password()).toHaveFocus();
    // The error AND the hint are both linked to the input.
    expect(password().getAttribute('aria-describedby')!.split(' ')).toHaveLength(2);
    expect(api.count('POST /auth/register')).toBe(0);
  });

  it('rejects a bad email', async () => {
    const { user } = await setup();
    await fillAndSubmit(user, 'Asha Rao', 'asha@', 'Passw0rd123');
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(email()).toHaveFocus();
  });
});

describe('RegisterPage: submitting', () => {
  it('sends name, trimmed+lowercased email and password (and nothing else, never a role)', async () => {
    let body: unknown;
    const { user } = await setup('/register', {
      'POST /auth/register': (config) => {
        body = JSON.parse(config.data as string);
        return registerOk(config);
      },
    });
    await fillAndSubmit(user, '  Asha Rao ', ' Asha@Example.COM ', 'Passw0rd123');
    await screen.findByTestId('landed');
    expect(body).toEqual({ name: 'Asha Rao', email: 'asha@example.com', password: 'Passw0rd123' });
  });

  it('on success: toast, and customers land on /menu', async () => {
    const { user } = await setup('/register', { 'POST /auth/register': registerOk });
    await fillAndSubmit(user);
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/menu$/);
    expect(toastRegion()).toHaveTextContent(
      'Success: Account created. Welcome to OrderDesk, Asha Rao!',
    );
  });

  it('goes to the return-to location, but ignores an unsafe one', async () => {
    const good = await setup(
      { pathname: '/register', state: { from: { pathname: '/app/today', search: '', hash: '' } } },
      { 'POST /auth/register': registerOk },
    );
    await fillAndSubmit(good.user);
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/app\/today$/);
  });

  it('ignores an unsafe return-to', async () => {
    const { user } = await setup(
      { pathname: '/register', state: { from: { pathname: '//evil.com', search: '', hash: '' } } },
      { 'POST /auth/register': registerOk },
    );
    await fillAndSubmit(user);
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/menu$/);
  });

  it('disables the button and shows progress while pending', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { api, user } = await setup('/register', {
      'POST /auth/register': async (config) => {
        await gate;
        return registerOk(config);
      },
    });
    await fillAndSubmit(user);
    const busy = await screen.findByRole('button', { name: /creating account/i });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await user.click(busy);
    release();
    await screen.findByTestId('landed');
    expect(api.count('POST /auth/register')).toBe(1);
  });
});

describe('RegisterPage: server errors', () => {
  it('409 is mapped to the email field (error, aria-invalid, focus)', async () => {
    const { user } = await setup('/register', {
      'POST /auth/register': () => ({
        status: 409,
        data: errorBody('CONFLICT', 'Email already registered'),
      }),
    });
    await fillAndSubmit(user);

    await waitFor(() => expect(email()).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByText(/account with this email already exists/i)).toBeInTheDocument();
    expect(email()).toHaveFocus();
    expect(name()).toHaveAttribute('aria-invalid', 'false');
    expect(password()).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('server validation details are mapped to their fields', async () => {
    const { user } = await setup('/register', {
      'POST /auth/register': () => ({
        status: 400,
        data: errorBody('VALIDATION_ERROR', 'Request validation failed', [
          { path: 'body.name', message: 'Name is not allowed' },
          { path: 'body.password', message: 'Password is too common' },
        ]),
      }),
    });
    await fillAndSubmit(user);
    expect(await screen.findByText('Name is not allowed')).toBeInTheDocument();
    expect(screen.getByText('Password is too common')).toBeInTheDocument();
    expect(name()).toHaveAttribute('aria-invalid', 'true');
    expect(password()).toHaveAttribute('aria-invalid', 'true');
    expect(email()).toHaveAttribute('aria-invalid', 'false');
    expect(name()).toHaveFocus(); // first mapped field in form order
  });

  it('details for unknown fields fall back to a form-level alert', async () => {
    const { user } = await setup('/register', {
      'POST /auth/register': () => ({
        status: 400,
        data: errorBody('VALIDATION_ERROR', 'Request validation failed', [
          { path: 'body', message: 'Something odd was rejected' },
        ]),
      }),
    });
    await fillAndSubmit(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something odd was rejected');
  });

  it('5xx and network errors show a toast', async () => {
    const server = await setup('/register', {
      'POST /auth/register': () => ({
        status: 503,
        data: errorBody('INTERNAL', 'Service unavailable'),
      }),
    });
    await fillAndSubmit(server.user);
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Error: Service unavailable'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a network failure shows a toast', async () => {
    const { user } = await setup('/register', {
      'POST /auth/register': () => {
        throw new AxiosError('Network Error', 'ERR_NETWORK');
      },
    });
    await fillAndSubmit(user);
    await waitFor(() => expect(toastRegion()).toHaveTextContent(/cannot reach the server/i));
  });
});

describe('RegisterPage: already logged in', () => {
  it('redirects a logged-in user away from /register', async () => {
    installFakeApi({
      'POST /auth/refresh': () => ({ status: 200, data: { accessToken: 'tok' } }),
      'GET /auth/me': () => ({ status: 200, data: { user: created } }),
    });
    renderAuthPages('/register');
    expect(await screen.findByTestId('landed')).toHaveTextContent(/^\/menu$/);
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
  });
});
