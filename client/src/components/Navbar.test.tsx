import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../features/auth/AuthContext';
import { ToastProvider } from '../features/toast/ToastProvider';
import { installFakeApi } from '../test/fakeApi';
import type { Role, User } from '../types/api';
import { Layout } from './Layout';

const makeUser = (role: Role): User => ({
  id: '1',
  name: 'Pat',
  email: 'p@example.com',
  role,
  agencyId: 'a1',
  businessId: role === 'agency_admin' ? null : 'b1',
  mustChangePassword: false,
  isDemoAccount: false,
});

const BUSINESSES = [
  { id: 'b1', name: 'Northstar Realty' },
  { id: 'b2', name: 'Brightsmile Dental' },
];

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{`${pathname}${search}`}</p>;
}

function renderLayout(user: User | null, isLoading = false, path = '/') {
  installFakeApi({
    'GET /businesses': () => ({ status: 200, data: { data: BUSINESSES } }),
  });
  const value: AuthContextValue = {
    user,
    isLoading,
    login: vi.fn(),
    register: vi.fn(),
    changePassword: vi.fn(),
    logout: vi.fn(),
  };
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext.Provider value={value}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<p>home content</p>} />
                <Route path="*" element={<Where />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const nav = () => within(screen.getByRole('navigation', { name: 'Primary' }));
const linkNames = () =>
  nav()
    .getAllByRole('link')
    .map((a) => a.textContent);

beforeEach(() => {
  document.title = '';
});

describe('Layout and Navbar', () => {
  it('has a skip link first, a main landmark it points to, a banner and a footer', () => {
    renderLayout(null);
    const skip = screen.getByRole('link', { name: /skip to main content/i });
    expect(skip).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toHaveTextContent('Jawab');
    expect(document.body.querySelector('a')).toBe(skip);
  });

  it('uses APP_NAME for the title and the brand link', () => {
    renderLayout(null);
    expect(document.title).toBe('Jawab');
    expect(nav().getByRole('link', { name: 'Jawab' })).toHaveAttribute('href', '/');
  });

  it('guest: log in and sign up links, no log out', () => {
    renderLayout(null);
    expect(nav().getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Sign up' })).toBeInTheDocument();
    expect(nav().queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
  });

  it('shows neither guest nor user links while the session is restoring', () => {
    renderLayout(null, true);
    expect(nav().queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(nav().queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
  });

  it('the mobile menu button toggles aria-expanded', async () => {
    const user = userEvent.setup();
    renderLayout(null);
    const toggle = nav().getByRole('button', { name: /main menu/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'primary-menu');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('role-aware navigation', () => {
  it.each<[Role, string[]]>([
    ['agency_admin', ['Jawab', 'Agency', 'Inbox', 'Dashboard', 'Reports', 'Settings']],
    ['business_owner', ['Jawab', 'Inbox', 'Today', 'Board', 'Dashboard', 'Reports', 'Settings']],
    ['business_staff', ['Jawab', 'Inbox', 'Today', 'Board']],
  ])('%s sees exactly its links and a log out button', (role, expected) => {
    renderLayout(makeUser(role), false, '/app/inbox');
    expect(linkNames()).toEqual(expected);
    expect(nav().getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    expect(nav().queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('marks the current link with aria-current (not by colour alone)', () => {
    renderLayout(makeUser('business_owner'), false, '/app/today');
    expect(nav().getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: 'Inbox' })).not.toHaveAttribute('aria-current');
  });

  it('only the admin gets the business switcher', async () => {
    renderLayout(makeUser('agency_admin'), false, '/app/inbox');
    expect(await nav().findByLabelText('Business')).toBeInTheDocument();
  });

  it.each<Role>(['business_owner', 'business_staff'])('%s never sees the switcher', (role) => {
    renderLayout(makeUser(role), false, '/app/inbox');
    expect(nav().queryByLabelText('Business')).not.toBeInTheDocument();
  });
});

describe('business switcher and the URL', () => {
  it('lists the businesses from GET /businesses and reflects ?b= from the URL', async () => {
    renderLayout(makeUser('agency_admin'), false, '/app/inbox?b=b2');
    const select = (await nav().findByRole('option', { name: 'Brightsmile Dental' })).closest(
      'select',
    )!;
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose a business', 'Northstar Realty', 'Brightsmile Dental']);
    expect(select).toHaveValue('b2');
  });

  it('choosing a business puts it in the URL, and nav links keep it', async () => {
    const user = userEvent.setup();
    renderLayout(makeUser('agency_admin'), false, '/app/inbox');
    const select = await nav().findByLabelText('Business');
    await nav().findByRole('option', { name: 'Northstar Realty' });
    await user.selectOptions(select, 'b1');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/inbox?b=b1');
    expect(nav().getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/app/dashboard?b=b1',
    );
  });

  it('says so when ?b= is not one of the admin’s businesses', async () => {
    renderLayout(makeUser('agency_admin'), false, '/app/inbox?b=nope');
    expect(await screen.findByText('That business is not in your agency.')).toBeInTheDocument();
  });

  it('a business user cannot override their business with ?b=', () => {
    renderLayout(makeUser('business_owner'), false, '/app/inbox?b=b2');
    // No switcher, and the links carry no business param: the API scopes by the token anyway.
    expect(nav().queryByLabelText('Business')).not.toBeInTheDocument();
    expect(nav().getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/app/dashboard',
    );
  });
});

describe('mobile bottom navigation', () => {
  const bottom = () => within(screen.getByRole('navigation', { name: 'Bottom' }));

  it.each<Role>(['business_owner', 'business_staff'])(
    '%s gets Inbox, Today, Board and More under /app',
    (role) => {
      renderLayout(makeUser(role), false, '/app/inbox');
      expect(
        bottom()
          .getAllByRole('link')
          .map((a) => a.textContent),
      ).toEqual(['Inbox', 'Today', 'Board']);
      expect(bottom().getByRole('button', { name: 'More' })).toBeInTheDocument();
    },
  );

  it('More lists the remaining links for an owner, and only log out for staff', async () => {
    const user = userEvent.setup();
    const owner = renderLayout(makeUser('business_owner'), false, '/app/inbox');
    await user.click(bottom().getByRole('button', { name: 'More' }));
    expect(
      bottom()
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Dashboard', 'Reports', 'Settings', 'Inbox', 'Today', 'Board']); // the More panel opens above the bar
    owner.unmount();

    renderLayout(makeUser('business_staff'), false, '/app/inbox');
    await user.click(bottom().getByRole('button', { name: 'More' }));
    expect(bottom().getAllByRole('link')).toHaveLength(3);
    expect(bottom().getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });

  it('is not shown to admins, guests, or outside /app', () => {
    const a = renderLayout(makeUser('agency_admin'), false, '/app/agency');
    expect(screen.queryByRole('navigation', { name: 'Bottom' })).not.toBeInTheDocument();
    a.unmount();
    const b = renderLayout(null, false, '/app/inbox');
    expect(screen.queryByRole('navigation', { name: 'Bottom' })).not.toBeInTheDocument();
    b.unmount();
    renderLayout(makeUser('business_owner'), false, '/');
    expect(screen.queryByRole('navigation', { name: 'Bottom' })).not.toBeInTheDocument();
  });
});
