import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from './Root';
import { resetSessionRestore } from './features/auth/session';
import { clearAccessToken } from './lib/tokenStore';
import { installFakeApi } from './test/fakeApi';

beforeEach(() => {
  resetSessionRestore();
  clearAccessToken();
});
afterEach(() => vi.unstubAllGlobals());

const formReply = () =>
  new Response(
    JSON.stringify({
      business: { name: 'Northstar Realty', vertical: 'real_estate' },
      form: { askBudget: false, askTimeline: false, consentText: 'I agree.', consentVersion: 1 },
      renderToken: 't',
    }),
    { status: 200 },
  );

describe('route split', () => {
  it('/f/* never starts a session: no /auth/refresh, and only the public form API is called', async () => {
    const api = installFakeApi({}); // would answer any axios call, and record it
    const fetchMock = vi.fn(() => Promise.resolve(formReply()));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/f/abc123']}>
        <Root />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { name: 'Contact Northstar Realty' }),
    ).toBeInTheDocument();
    expect(api.calls).toEqual([]); // axios (and so the refresh interceptor) was never used
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as string[])[0]).toBe('/api/v1/public/forms/abc123');
  });

  it('every other route still gets the authenticated app, which restores the session', async () => {
    const api = installFakeApi({
      'POST /auth/refresh': () => ({
        status: 401,
        data: { error: { code: 'UNAUTHENTICATED', message: 'no' } },
      }),
    });
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Root />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(api.count('POST /auth/refresh')).toBe(1);
  });
});
