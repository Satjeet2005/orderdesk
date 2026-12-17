import type { LeadFacts } from './types';

const PAISE_PER_RUPEE = 100;
const LAKH = 100_000;
const CRORE = 10_000_000;

const trim = (n: number) => String(+n.toFixed(2));

/** "60L", "1.2Cr" or "25,000": the number alone, for the short form. */
function shortAmount(paise: number): string {
  const rupees = paise / PAISE_PER_RUPEE;
  if (rupees >= CRORE) return `${trim(rupees / CRORE)}Cr`;
  if (rupees >= LAKH) return `${trim(rupees / LAKH)}L`;
  return new Intl.NumberFormat('en-IN').format(Math.round(rupees));
}

/** "60 lakh", "1.2 crore" or "25,000": the number alone, for the spoken form. */
function longAmount(paise: number): string {
  const rupees = paise / PAISE_PER_RUPEE;
  if (rupees >= CRORE) return `${trim(rupees / CRORE)} crore`;
  if (rupees >= LAKH) return `${trim(rupees / LAKH)} lakh`;
  return new Intl.NumberFormat('en-IN').format(Math.round(rupees));
}

function budgetParts(f: LeadFacts, amount: (p: number) => string, style: 'short' | 'long') {
  const { budgetMinPaise: min, budgetMaxPaise: max } = f;
  if (min && max && min !== max) {
    return style === 'short'
      ? `₹${amount(min)}–${amount(max)}`
      : `Budget ₹${amount(min)} to ₹${amount(max)}`;
  }
  if (max && !min)
    return style === 'short' ? `₹${amount(max)} max` : `Budget up to ₹${amount(max)}`;
  if (min && !max) return style === 'short' ? `₹${amount(min)}+` : `Budget from ₹${amount(min)}`;
  if (min && max) return style === 'short' ? `₹${amount(max)}` : `Budget ₹${amount(max)}`;
  return null;
}

/** "BHK" glued to its number reads fine on screen ("3BHK"); spoken text keeps the words apart. */
const shortRequirement = (r: string) => r.replace(/(\d)\s+BHK/gi, '$1BHK');

export interface FactsLine {
  /** What is drawn: "₹60L max · Sector 70 · 3BHK flat". */
  short: string;
  /** What a screen reader says instead: "Budget up to ₹60 lakh, Sector 70, 3 BHK flat". */
  spoken: string;
}

/** One line from the stored facts; null when there is nothing to show. */
export function factsLine(facts: LeadFacts | null | undefined): FactsLine | null {
  if (!facts) return null;
  const short = [
    budgetParts(facts, shortAmount, 'short'),
    facts.location,
    facts.requirement ? shortRequirement(facts.requirement) : null,
  ].filter((v): v is string => Boolean(v));
  if (short.length === 0) return null;
  const spoken = [budgetParts(facts, longAmount, 'long'), facts.location, facts.requirement].filter(
    (v): v is string => Boolean(v),
  );
  return { short: short.join(' · '), spoken: spoken.join(', ') };
}
