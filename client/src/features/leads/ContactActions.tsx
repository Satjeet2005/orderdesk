import { Tag } from './LeadBadges';
import type { LeadContact } from './types';

const E164 = /^\+[1-9]\d{6,14}$/;
const button =
  'inline-flex min-h-[44px] items-center justify-center rounded-md border px-4 py-2 font-medium';

/**
 * Call and WhatsApp. A demo number is fictional and can never be dialled, so both are disabled
 * and the reason is written next to them. Real numbers become tel: and wa.me links; the number
 * is checked against E.164 first, so nothing odd can end up inside a link.
 */
export function ContactActions({ contact }: { contact: LeadContact }) {
  const phone = contact.phone;
  if (!phone) return null;

  if (contact.isDemo) {
    return (
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled className={`${button} border-gray-300 text-gray-500`}>
            Call
          </button>
          <button type="button" disabled className={`${button} border-gray-300 text-gray-500`}>
            WhatsApp
          </button>
          <Tag tone="amber">Demo number</Tag>
        </div>
        <p className="mt-1 text-sm text-gray-700">
          This is a fictional demo number, so calling and WhatsApp are turned off.
        </p>
      </div>
    );
  }
  if (!E164.test(phone)) return null;

  return (
    <div className="flex flex-wrap gap-2">
      <a href={`tel:${phone}`} className={`${button} border-gray-600 bg-white hover:bg-gray-100`}>
        Call
      </a>
      <a
        href={`https://wa.me/${encodeURIComponent(phone.slice(1))}`}
        target="_blank"
        rel="noopener noreferrer"
        className={`${button} border-green-800 bg-white text-green-900 hover:bg-green-50`}
      >
        WhatsApp
      </a>
    </div>
  );
}
