import { useState } from 'react';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, type DemoAccount } from './demoAccounts';

// Only fills the form. Logging in still takes a deliberate click on "Log in".
export function DemoAccounts({ onFill }: { onFill: (account: DemoAccount) => void }) {
  const [filled, setFilled] = useState<string | null>(null);

  return (
    <section
      aria-labelledby="demo-heading"
      className="mt-6 rounded-md border border-dashed border-gray-400 bg-white p-4"
    >
      <h2 id="demo-heading" className="text-base font-semibold">
        Demo accounts
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        For trying out the app. The password for all of them is{' '}
        <code className="rounded bg-gray-100 px-1">{DEMO_PASSWORD}</code> (demo only, never use it
        anywhere real).
      </p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {DEMO_ACCOUNTS.map((account) => (
          <li key={account.role}>
            <button
              type="button"
              onClick={() => {
                onFill(account);
                setFilled(account.label);
              }}
              className="rounded-md border border-gray-400 px-3 py-2 text-sm font-medium hover:bg-gray-100"
            >
              Fill {account.label.toLowerCase()} account
            </button>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="mt-2 min-h-5 text-sm text-gray-700">
        {filled ? `${filled} demo account filled in. Press “Log in” to continue.` : ''}
      </p>
    </section>
  );
}
