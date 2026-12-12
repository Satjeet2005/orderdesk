import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '../test/fakeApi';
import { CATALOGUE, item, menuHandlers, type MenuParams } from '../test/fakeMenu';
import { makeUser, renderWithApp, seedCart, type Who } from '../test/renderWithApp';
import { MenuPage } from './MenuPage';

const routes = (
  <>
    <Route path="/menu" element={<MenuPage />} />
    <Route path="/login" element={<h1>login page</h1>} />
  </>
);

const manyDishes = Array.from({ length: 30 }, (_, i) =>
  item({ id: `d${i}`, name: `Dish ${String(i + 1).padStart(2, '0')}` }),
);

function setup(opts: { who?: Who; entry?: string; items?: typeof CATALOGUE } = {}) {
  const requests: MenuParams[] = [];
  const api = installFakeApi(menuHandlers(opts.items ?? CATALOGUE, (p) => requests.push(p)));
  const app = renderWithApp({
    who: opts.who ?? makeUser('customer'),
    entry: opts.entry ?? '/menu',
    routes,
  });
  return { requests, api, ...app };
}

const url = () => screen.getByTestId('url').textContent;
const toasts = () =>
  screen
    .getAllByRole('status')
    .find((el) => el.getAttribute('aria-live') === 'polite' && el.className.includes('fixed'))!;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => localStorage.clear());

describe('MenuPage: states', () => {
  it('shows a skeleton while the first load is pending', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const handlers = menuHandlers(CATALOGUE, undefined, async (_p, respond) => {
      await gate;
      return respond();
    });
    installFakeApi(handlers);
    renderWithApp({ who: makeUser('customer'), entry: '/menu', routes });

    expect(await screen.findByText('Loading menu')).toBeInTheDocument();
    expect(screen.queryByText('Paneer Tikka Wrap')).not.toBeInTheDocument();
    release();
    expect(await screen.findByText('Paneer Tikka Wrap')).toBeInTheDocument();
    expect(screen.queryByText('Loading menu')).not.toBeInTheDocument();
  });

  it('shows items with price, veg label and description', async () => {
    setup();
    const wrap = (await screen.findByText('Paneer Tikka Wrap')).closest('li')!;
    expect(within(wrap).getByText('₹179.00')).toBeInTheDocument();
    expect(within(wrap).getByText('Veg')).toBeInTheDocument();
    expect(within(wrap).getByText('Paneer and mint')).toBeInTheDocument();
    const chicken = screen.getByText('Chicken Tikka Wrap').closest('li')!;
    expect(within(chicken).getByText('Non-veg')).toBeInTheDocument();
  });

  it('announces the result count in a polite live region', async () => {
    setup();
    const count = await screen.findByText('4 items found');
    expect(count).toHaveAttribute('aria-live', 'polite');
  });

  it('shows an empty state with a way to clear filters', async () => {
    const user = userEvent.setup();
    setup({ entry: '/menu?category=Wraps&veg=true&q=chicken' });
    expect(await screen.findByText('No items match your filters.')).toBeInTheDocument();
    expect(screen.getByText('0 items found')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Paneer Tikka Wrap')).toBeInTheDocument();
    expect(url()).toBe('/menu');
  });

  it('shows an error with a working retry', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const handlers = menuHandlers(CATALOGUE, undefined, (_p, respond) =>
      ++calls === 1
        ? { status: 500, data: { error: { code: 'INTERNAL', message: 'boom' } } }
        : respond(),
    );
    installFakeApi(handlers);
    renderWithApp({ who: makeUser('customer'), entry: '/menu', routes });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We couldn’t load the menu.');
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Paneer Tikka Wrap')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('never shows unavailable items, never asks for them, even if one slips through', async () => {
    const hidden = item({ id: 'x9', name: 'Sold Out Special', isAvailable: false });
    const requests: MenuParams[] = [];
    const handlers = menuHandlers(CATALOGUE, (p) => requests.push(p));
    // A misbehaving API that includes an unavailable item anyway:
    const original = handlers['GET /menu']!;
    handlers['GET /menu'] = (config) => {
      const result = original(config) as { status: number; data: { data: unknown[] } };
      result.data.data.push(hidden);
      return result;
    };
    installFakeApi(handlers);
    renderWithApp({ who: makeUser('customer'), entry: '/menu', routes });

    await screen.findByText('Paneer Tikka Wrap');
    expect(screen.queryByText('Sold Out Special')).not.toBeInTheDocument();
    expect(requests.every((p) => p.available === undefined)).toBe(true);
  });
});

describe('MenuPage: filters and URL sync', () => {
  it('category buttons come from the API, expose aria-pressed, and update the URL and results', async () => {
    const user = userEvent.setup();
    setup();
    const all = await screen.findByRole('button', { name: 'All' });
    expect(all).toHaveAttribute('aria-pressed', 'true');
    const wraps = await screen.findByRole('button', { name: 'Wraps (2)' });
    expect(wraps).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Drinks (1)' })).toBeInTheDocument();

    await user.click(wraps);
    expect(url()).toBe('/menu?category=Wraps');
    expect(wraps).toHaveAttribute('aria-pressed', 'true');
    expect(all).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(screen.queryByText('Masala Chai')).not.toBeInTheDocument());
    expect(screen.getByText('Chicken Tikka Wrap')).toBeInTheDocument();
    expect(await screen.findByText('2 items found')).toBeInTheDocument();

    await user.click(all);
    expect(url()).toBe('/menu');
  });

  it('the veg toggle filters and is reflected in the URL', async () => {
    const user = userEvent.setup();
    const { requests } = setup();
    await screen.findByText('Butter Chicken');
    await user.click(screen.getByRole('checkbox', { name: 'Vegetarian only' }));

    expect(url()).toBe('/menu?veg=true');
    await waitFor(() => expect(screen.queryByText('Butter Chicken')).not.toBeInTheDocument());
    expect(requests.at(-1)).toMatchObject({ veg: true });

    await user.click(screen.getByRole('checkbox', { name: 'Vegetarian only' }));
    expect(url()).toBe('/menu');
  });

  it('starts from the URL: filters, search box and checkbox all reflect it, and the API gets the same values', async () => {
    const { requests } = setup({ entry: '/menu?category=Wraps&veg=true&q=pan' });
    await screen.findByText('Paneer Tikka Wrap');
    expect(screen.getByRole('button', { name: 'Wraps (2)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: 'Vegetarian only' })).toBeChecked();
    expect(screen.getByLabelText('Search the menu')).toHaveValue('pan');
    expect(requests[0]).toMatchObject({
      category: 'Wraps',
      veg: true,
      q: 'pan',
      page: 1,
      limit: 12,
    });
  });

  it('ignores junk in the URL instead of breaking', async () => {
    const { requests } = setup({ entry: '/menu?page=abc&veg=maybe&q=a' });
    await screen.findByText('Paneer Tikka Wrap');
    expect(requests[0]).toMatchObject({ page: 1 });
    expect(requests[0]?.q).toBeUndefined();
    expect(requests[0]?.veg).toBeUndefined();
    expect(screen.getByLabelText('Search the menu')).toHaveValue('');
  });
});

describe('MenuPage: search', () => {
  it('debounces: nothing is sent while typing, then ONE request with the final text', async () => {
    const user = userEvent.setup();
    const { requests } = setup();
    await screen.findByText('Paneer Tikka Wrap');
    const before = requests.length;

    await user.type(screen.getByLabelText('Search the menu'), 'pane');
    expect(requests).toHaveLength(before);
    await sleep(150); // still inside the 300 ms window
    expect(requests).toHaveLength(before);

    await waitFor(() => expect(requests.some((p) => p.q === 'pane')).toBe(true));
    expect(requests.map((p) => p.q).filter(Boolean)).toEqual(['pane']);
    expect(url()).toBe('/menu?q=pane');
    await waitFor(() => expect(screen.queryByText('Masala Chai')).not.toBeInTheDocument());
  });

  it('never sends fewer than 2 characters, and tells the user why', async () => {
    const user = userEvent.setup();
    const { requests } = setup();
    await screen.findByText('Paneer Tikka Wrap');
    const input = screen.getByLabelText('Search the menu');

    await user.type(input, 'a');
    await sleep(450); // past the debounce
    expect(screen.getByText('Type at least 2 characters to search.')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-describedby', 'menu-search-hint');
    expect(input).toHaveValue('a'); // the box keeps what was typed
    expect(requests.every((p) => p.q === undefined)).toBe(true);
    expect(url()).toBe('/menu');

    await user.type(input, 'p');
    await waitFor(() => expect(requests.some((p) => p.q === 'ap')).toBe(true));
    expect(screen.queryByText('Type at least 2 characters to search.')).not.toBeInTheDocument();

    // Deleting back down to one character removes the search again.
    await user.type(input, '{Backspace}');
    await waitFor(() => expect(url()).toBe('/menu'));
    expect(requests.every((p) => p.q === undefined || p.q.length >= 2)).toBe(true);
  });

  it('trims whitespace and treats a blank search as no search', async () => {
    const user = userEvent.setup();
    const { requests } = setup();
    await screen.findByText('Paneer Tikka Wrap');
    await user.type(screen.getByLabelText('Search the menu'), '   ');
    await sleep(450);
    expect(requests.every((p) => p.q === undefined)).toBe(true);
  });

  it('typing a search resets to page 1', async () => {
    const user = userEvent.setup();
    setup({ items: manyDishes, entry: '/menu?page=2' });
    await screen.findByText('Dish 13');
    await user.type(screen.getByLabelText('Search the menu'), 'dish');
    await waitFor(() => expect(url()).toBe('/menu?q=dish'));
  });
});

describe('MenuPage: pagination', () => {
  it('pages through results, keeping the old page on screen while the next one loads', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const handlers = menuHandlers(manyDishes, undefined, async (p, respond) => {
      if (p.page === 2) await gate;
      return respond();
    });
    installFakeApi(handlers);
    renderWithApp({ who: makeUser('customer'), entry: '/menu', routes });

    await screen.findByText('Dish 01');
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(url()).toBe('/menu?page=2');
    // keepPreviousData: page 1 stays visible (dimmed, busy), no skeleton flash.
    expect(screen.getByText('Dish 01')).toBeInTheDocument();
    expect(screen.queryByText('Loading menu')).not.toBeInTheDocument();
    expect(screen.getByText('Dish 01').closest('ul')).toHaveAttribute('aria-busy', 'true');

    release();
    expect(await screen.findByText('Dish 13')).toBeInTheDocument();
    expect(screen.queryByText('Dish 01')).not.toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
    expect(screen.getByText('30 items found')).toBeInTheDocument();
  });

  it('disables Next on the last page and goes back with Previous', async () => {
    const user = userEvent.setup();
    setup({ items: manyDishes, entry: '/menu?page=3' });
    await screen.findByText('Dish 25');
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(url()).toBe('/menu?page=2');
  });

  it('hides pagination when everything fits on one page', async () => {
    setup();
    await screen.findByText('Paneer Tikka Wrap');
    expect(screen.queryByRole('navigation', { name: 'Menu pages' })).not.toBeInTheDocument();
  });
});

describe('MenuPage: who can order', () => {
  it('customers get labelled Add to cart buttons that add to the cart and confirm with a toast', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole('button', { name: 'Add Paneer Tikka Wrap to cart' }));
    expect(screen.getByTestId('cart-count')).toHaveTextContent('1');
    expect(toasts()).toHaveTextContent('Added Paneer Tikka Wrap to your cart.');

    await user.click(screen.getByRole('button', { name: 'Add Paneer Tikka Wrap to cart' }));
    expect(screen.getByTestId('cart-count')).toHaveTextContent('2');
    expect(screen.getByText('In cart: 2')).toBeInTheDocument();
    expect(screen.queryByText('Log in to order')).not.toBeInTheDocument();
  });

  it('refuses a 21st unit with an error toast and leaves the cart alone', async () => {
    const user = userEvent.setup();
    seedCart('customer-1', [
      { menuItemId: 'a1', name: 'Paneer Tikka Wrap', price: 17900, qty: 20 },
    ]);
    setup();
    await user.click(await screen.findByRole('button', { name: 'Add Paneer Tikka Wrap to cart' }));
    expect(toasts()).toHaveTextContent('You can order at most 20 of Paneer Tikka Wrap.');
    expect(screen.getByTestId('cart-count')).toHaveTextContent('20');
  });

  it('refuses a 31st distinct item with an error toast', async () => {
    const user = userEvent.setup();
    seedCart(
      'customer-1',
      Array.from({ length: 30 }, (_, i) => ({
        menuItemId: `x${i}`,
        name: `Other ${i}`,
        price: 100,
        qty: 1,
      })),
    );
    setup();
    await user.click(await screen.findByRole('button', { name: 'Add Masala Chai to cart' }));
    expect(toasts()).toHaveTextContent('Your cart can hold at most 30 different items.');
    expect(screen.getByTestId('cart-count')).toHaveTextContent('30');
  });

  it('guests see "Log in to order" instead, and come back to the same filtered menu afterwards', async () => {
    const user = userEvent.setup();
    setup({ who: 'guest', entry: '/menu?category=Wraps' });
    await screen.findByText('Paneer Tikka Wrap');
    expect(screen.queryByRole('button', { name: /add .* to cart/i })).not.toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Log in to order' });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/login');

    await user.click(links[0]!);
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(screen.getByTestId('from')).toHaveTextContent('/menu?category=Wraps');
  });

  it.each(['staff', 'owner'] as const)(
    '%s sees the menu but no ordering controls at all',
    async (role) => {
      setup({ who: makeUser(role) });
      await screen.findByText('Paneer Tikka Wrap');
      expect(screen.queryByRole('button', { name: /add .* to cart/i })).not.toBeInTheDocument();
      expect(screen.queryByText('Log in to order')).not.toBeInTheDocument();
      expect(screen.queryByText('Add to cart')).not.toBeInTheDocument();
    },
  );

  it('shows no ordering controls while the session is still being restored', async () => {
    setup({ who: 'loading' });
    await screen.findByText('Paneer Tikka Wrap');
    expect(screen.queryByText('Log in to order')).not.toBeInTheDocument();
    expect(screen.queryByText('Add to cart')).not.toBeInTheDocument();
  });
});
