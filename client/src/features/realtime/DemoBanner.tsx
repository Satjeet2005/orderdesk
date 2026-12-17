import { useState } from 'react';
import { useConfig } from '../config/useConfig';

const KEY = 'jawab.demoBanner.dismissed';

// Only a UI preference, kept for this browser session; nothing about the person.
const wasDismissed = () => {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

export function DemoBanner() {
  const { demoMode } = useConfig();
  const [dismissed, setDismissed] = useState(wasDismissed);
  if (!demoMode || dismissed) return null;
  return (
    <section
      aria-label="Demo notice"
      className="border-b border-amber-700 bg-amber-50 px-4 py-2 text-sm text-amber-950"
    >
      <div className="mx-auto flex max-w-5xl items-start justify-between gap-3">
        <p>
          <strong>Demo:</strong> everything here is fictional. Meta Lead Ads are simulated, and each
          lead&rsquo;s analysis card says where its score came from.
        </p>
        <button
          type="button"
          className="min-h-[44px] shrink-0 rounded-md border border-amber-800 px-3 py-1 font-medium hover:bg-amber-100"
          onClick={() => {
            try {
              sessionStorage.setItem(KEY, '1');
            } catch {
              /* private mode: dismissed for this page view only */
            }
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}
