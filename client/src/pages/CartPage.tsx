import { Link } from 'react-router-dom';
import { MAX_NOTES, MAX_QTY } from '../features/cart/cartReducer';
import { useCart } from '../features/cart/useCart';
import { formatPaise } from '../lib/formatters';

export function CartPage() {
  const { lines, notes, estimatedSubtotal, increment, decrement, remove, setNotes, clear } =
    useCart();

  if (lines.length === 0) {
    return (
      <section className="py-10 text-center">
        <h1 className="text-2xl font-semibold">Your cart is empty</h1>
        <p className="mt-2 text-gray-600">Add something tasty from the menu to get started.</p>
        <Link
          to="/menu"
          className="mt-6 inline-block rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800"
        >
          Browse the menu
        </Link>
      </section>
    );
  }

  return (
    <section>
      <h1 className="text-2xl font-semibold">Your cart</h1>

      <ul
        aria-label="Cart items"
        className="mt-4 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white"
      >
        {lines.map((line) => (
          <li
            key={line.menuItemId}
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div>
              <h2 className="font-medium">{line.name}</h2>
              <p className="text-sm text-gray-600">{formatPaise(line.price)} each</p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => decrement(line.menuItemId)}
                aria-label={`Decrease quantity of ${line.name}`}
                className="h-9 w-9 rounded-md border border-gray-400 text-lg"
              >
                <span aria-hidden="true">−</span>
              </button>
              <span aria-live="polite" className="w-8 text-center font-medium">
                <span className="sr-only">Quantity of {line.name}: </span>
                {line.qty}
              </span>
              <button
                type="button"
                onClick={() => increment(line.menuItemId)}
                disabled={line.qty >= MAX_QTY}
                aria-label={`Increase quantity of ${line.name}`}
                className="h-9 w-9 rounded-md border border-gray-400 text-lg disabled:opacity-40"
              >
                <span aria-hidden="true">+</span>
              </button>
            </div>

            <p className="w-28 text-right text-sm">
              <span className="text-gray-600">Est. </span>
              {formatPaise(line.price * line.qty)}
            </p>

            <button
              type="button"
              onClick={() => remove(line.menuItemId)}
              aria-label={`Remove ${line.name} from cart`}
              className="text-sm text-red-700 underline"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-4">
        <label htmlFor="cart-notes" className="block text-sm font-medium">
          Notes for the kitchen (optional)
        </label>
        <textarea
          id="cart-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={MAX_NOTES}
          rows={3}
          aria-describedby="cart-notes-count"
          className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2"
        />
        <p id="cart-notes-count" className="mt-1 text-sm text-gray-600">
          {notes.length}/{MAX_NOTES} characters
        </p>
      </div>

      <div className="mt-6 rounded-lg border border-gray-200 bg-white p-4">
        <p className="flex items-baseline justify-between text-lg font-semibold">
          <span>Estimated subtotal</span>
          <span>{formatPaise(estimatedSubtotal)}</span>
        </p>
        <p className="mt-1 text-sm text-gray-600">
          This is an estimate. The restaurant calculates the final total from its current prices
          when you place the order.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            to="/checkout"
            className="rounded-md bg-orange-700 px-4 py-2 font-medium text-white hover:bg-orange-800"
          >
            Proceed to checkout
          </Link>
          <button
            type="button"
            onClick={clear}
            className="rounded-md border border-gray-400 px-4 py-2 font-medium"
          >
            Clear cart
          </button>
        </div>
      </div>
    </section>
  );
}
