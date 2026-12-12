import { Link, useLocation } from 'react-router-dom';
import { formatPaise } from '../../lib/formatters';
import type { MenuItem } from '../../types/api';
import { useAuth } from '../auth/useAuth';
import { MAX_LINES, MAX_QTY } from '../cart/cartReducer';
import { useCart } from '../cart/useCart';
import { useToast } from '../toast/useToast';

// Who sees what: customers get "Add to cart", guests get a link to log in (and come back
// here afterwards), staff and owner get no ordering controls at all.
function OrderAction({ item }: { item: MenuItem }) {
  const { user, isLoading } = useAuth();
  const { lines, add } = useCart();
  const { showToast } = useToast();
  const location = useLocation();

  if (isLoading) return null;

  if (!user) {
    return (
      <Link
        to="/login"
        state={{ from: location }}
        className="inline-block rounded-md border border-orange-700 px-3 py-2 text-sm font-medium text-orange-800 hover:bg-orange-50"
      >
        Log in to order
      </Link>
    );
  }
  if (user.role !== 'customer') return null;

  const inCart = lines.find((l) => l.menuItemId === item.id)?.qty ?? 0;

  const handleAdd = () => {
    const outcome = add({ menuItemId: item.id, name: item.name, price: item.price });
    if (outcome === 'added') showToast(`Added ${item.name} to your cart.`, 'success');
    else if (outcome === 'max_qty') {
      showToast(`You can order at most ${MAX_QTY} of ${item.name}.`, 'error');
    } else showToast(`Your cart can hold at most ${MAX_LINES} different items.`, 'error');
  };

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={handleAdd}
        aria-label={`Add ${item.name} to cart`}
        className="rounded-md bg-orange-700 px-3 py-2 text-sm font-medium text-white hover:bg-orange-800"
      >
        Add to cart
      </button>
      {inCart > 0 && <span className="text-sm text-gray-600">In cart: {inCart}</span>}
    </div>
  );
}

export function MenuItemCard({ item }: { item: MenuItem }) {
  return (
    <li className="flex flex-col rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      {item.imageUrl && (
        <img
          src={item.imageUrl}
          alt=""
          loading="lazy"
          className="mb-3 h-36 w-full rounded object-cover"
        />
      )}
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold">{item.name}</h3>
        {/* Text as well as colour, so the meaning never depends on colour alone. */}
        <span
          className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${
            item.isVeg ? 'border-green-700 text-green-800' : 'border-red-700 text-red-800'
          }`}
        >
          {item.isVeg ? 'Veg' : 'Non-veg'}
        </span>
      </div>
      {item.description && <p className="mt-1 text-sm text-gray-600">{item.description}</p>}
      <p className="mt-2 font-medium">{formatPaise(item.price)}</p>
      <div className="mt-auto pt-3">
        <OrderAction item={item} />
      </div>
    </li>
  );
}
