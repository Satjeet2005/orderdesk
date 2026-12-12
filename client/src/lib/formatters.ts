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
