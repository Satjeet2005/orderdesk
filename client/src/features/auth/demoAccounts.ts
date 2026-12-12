// The accounts created by `npm run seed` in the server. Demo-only: the password is public.
export const DEMO_PASSWORD = 'Demo@1234';

export const DEMO_ACCOUNTS = [
  { role: 'customer', label: 'Customer', email: 'customer@orderdesk.demo' },
  { role: 'staff', label: 'Staff', email: 'staff@orderdesk.demo' },
  { role: 'owner', label: 'Owner', email: 'owner@orderdesk.demo' },
] as const;

export type DemoAccount = (typeof DEMO_ACCOUNTS)[number];
