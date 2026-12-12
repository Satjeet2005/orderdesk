import type { Role } from '../../types/api';

export interface AppRouteDef {
  /** Relative to /app. */
  path: string;
  title: string;
  /** Who may open it (PRD 16.1). Everyone logged in when omitted. */
  roles?: Role[];
  /** True when the page shows one business's data (an admin must pick a business first). */
  needsBusiness: boolean;
}

const OWNER_ADMIN: Role[] = ['business_owner', 'agency_admin'];

// Every page under /app is a placeholder in Sprint 0; the real screens arrive in later sprints.
export const APP_ROUTES: AppRouteDef[] = [
  { path: 'agency', title: 'Agency', roles: ['agency_admin'], needsBusiness: false },
  { path: 'inbox', title: 'Inbox', needsBusiness: true },
  { path: 'today', title: 'Today', needsBusiness: true },
  { path: 'leads/:id', title: 'Lead', needsBusiness: true },
  { path: 'board', title: 'Board', needsBusiness: true },
  { path: 'dashboard', title: 'Dashboard', roles: OWNER_ADMIN, needsBusiness: true },
  { path: 'reports', title: 'Reports', roles: OWNER_ADMIN, needsBusiness: true },
  { path: 'reports/:id', title: 'Report', roles: OWNER_ADMIN, needsBusiness: true },
  {
    path: 'settings/business',
    title: 'Business settings',
    roles: OWNER_ADMIN,
    needsBusiness: true,
  },
  { path: 'settings/form', title: 'Form settings', roles: OWNER_ADMIN, needsBusiness: true },
  {
    path: 'settings/integrations',
    title: 'Integrations',
    roles: OWNER_ADMIN,
    needsBusiness: true,
  },
  { path: 'settings/team', title: 'Team', roles: OWNER_ADMIN, needsBusiness: true },
  { path: 'settings/ad-spend', title: 'Ad spend', roles: OWNER_ADMIN, needsBusiness: true },
  { path: 'import', title: 'Import leads', roles: OWNER_ADMIN, needsBusiness: true },
];
