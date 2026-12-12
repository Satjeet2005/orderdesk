// The accounts created by `npm run seed` in the server. Demo-only: the password is public.
export const DEMO_PASSWORD = 'Demo@1234';

export const DEMO_ACCOUNTS = [
  { role: 'agency_admin', label: 'Admin', email: 'admin@jawab.demo' },
  { role: 'business_owner', label: 'Owner', email: 'owner@jawab.demo' },
  { role: 'business_staff', label: 'Staff', email: 'staff@jawab.demo' },
] as const;

export type DemoAccount = (typeof DEMO_ACCOUNTS)[number];
