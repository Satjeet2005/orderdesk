const rupeeGrouping = new Intl.NumberFormat('en-IN');

// Paise (integer) to a display string like "₹1,00,000.50". Integer math only, so no float
// rounding surprises; Intl en-IN supplies the lakh/crore digit grouping.
export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(`formatPaise expects an integer number of paise, got ${paise}`);
  }
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const remainder = String(abs % 100).padStart(2, '0');
  return `${sign}₹${rupeeGrouping.format(rupees)}.${remainder}`;
}

export const MAX_RUPEES = 1_000_000_000; // 100 crore, the API's ceiling

export type RupeeParse = { ok: true; paise: number } | { ok: false; error: string };

/**
 * What a person typed ("50,000", "₹ 1,50,000", "50000.5") to integer paise. String math only (no
 * float), at most two decimals, no signs or letters.
 */
export function parseRupeesToPaise(input: string): RupeeParse {
  const cleaned = input.replace(/[₹\s,]/g, '');
  if (cleaned === '') return { ok: false, error: 'Enter an amount in rupees.' };
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) {
    return { ok: false, error: 'Use digits only, for example 50000 or 50,000.50.' };
  }
  const [whole = '0', fraction = ''] = cleaned.split('.');
  const rupees = Number(whole);
  if (!Number.isSafeInteger(rupees) || rupees > MAX_RUPEES) {
    return { ok: false, error: 'That amount is too large. The limit is ₹100 crore.' };
  }
  return { ok: true, paise: rupees * 100 + Number(fraction.padEnd(2, '0')) };
}
