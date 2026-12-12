import { z } from 'zod';
import { EMPTY_CART, MAX_LINES, MAX_NOTES, MAX_QTY, type CartState } from './cartReducer';

// Cart only (never tokens) may live in localStorage. The key includes the user id so one
// account on a shared browser never sees another account's cart.
const PREFIX = 'orderdesk.cart.';
const VERSION = 1;
const keyFor = (userId: string) => `${PREFIX}v${VERSION}.${userId}`;

// Anything read back from storage is untrusted (old versions, hand-edited, corrupted).
const storedCartSchema = z
  .object({
    version: z.literal(VERSION),
    lines: z
      .array(
        z.object({
          menuItemId: z.string().min(1).max(64),
          name: z.string().min(1).max(80),
          price: z.number().int().min(1),
          qty: z.number().int().min(1).max(MAX_QTY),
        }),
      )
      .max(MAX_LINES),
    notes: z.string().max(MAX_NOTES),
  })
  .refine(
    (cart) => new Set(cart.lines.map((l) => l.menuItemId)).size === cart.lines.length,
    'duplicate lines',
  );

// Never throws: missing, corrupt, outdated or unreadable data all just mean an empty cart.
export function loadCart(userId: string): CartState {
  try {
    const raw = window.localStorage.getItem(keyFor(userId));
    if (raw === null) return EMPTY_CART;
    const parsed = storedCartSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return EMPTY_CART;
    return { lines: parsed.data.lines, notes: parsed.data.notes };
  } catch {
    return EMPTY_CART;
  }
}

// Storage can be full or blocked (private mode): losing persistence must not break the app.
export function saveCart(userId: string, cart: CartState): void {
  try {
    const payload = { version: VERSION, lines: cart.lines, notes: cart.notes };
    window.localStorage.setItem(keyFor(userId), JSON.stringify(payload));
  } catch {
    // ignore
  }
}

// Used on logout: removes every stored cart on this browser, whatever its version or owner.
export function clearAllStoredCarts(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    keys.forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // ignore
  }
}
