// The link a person opens to send a reply themselves. Built on the server, in one place, so the
// text is always encoded properly and a fictional demo number can never be turned into a link.

const encode = (s) => encodeURIComponent(String(s ?? ''));

/**
 * @returns {{ url: string|null, disabledReason: 'demo_number'|'no_phone'|'no_email'|null }}
 */
export function replyLink({ channel, contact, text, subject = '' }) {
  if (contact?.isDemo) return { url: null, disabledReason: 'demo_number' };
  if (channel === 'whatsapp') {
    const digits = String(contact?.phone ?? '').replace(/\D/g, '');
    if (!digits) return { url: null, disabledReason: 'no_phone' };
    return { url: `https://wa.me/${digits}?text=${encode(text)}`, disabledReason: null };
  }
  const email = String(contact?.email ?? '').trim();
  if (!email) return { url: null, disabledReason: 'no_email' };
  const address = encode(email).replace(/%40/g, '@');
  const query = [subject ? `subject=${encode(subject)}` : null, `body=${encode(text)}`]
    .filter(Boolean)
    .join('&');
  return { url: `mailto:${address}?${query}`, disabledReason: null };
}
