import type { Role } from '../../types/api';

export interface NavLinkItem {
  to: string;
  label: string;
}

const INBOX = { to: '/app/inbox', label: 'Inbox' };
const TODAY = { to: '/app/today', label: 'Today' };
const BOARD = { to: '/app/board', label: 'Board' };
const DASHBOARD = { to: '/app/dashboard', label: 'Dashboard' };
const REPORTS = { to: '/app/reports', label: 'Reports' };
const SETTINGS = { to: '/app/settings/business', label: 'Settings' };
const AGENCY = { to: '/app/agency', label: 'Agency' };

// The main navigation for each role (PRD 16.1). UI only: the API enforces access.
const NAV: Record<Role, NavLinkItem[]> = {
  agency_admin: [AGENCY, INBOX, DASHBOARD, REPORTS, SETTINGS],
  business_owner: [INBOX, TODAY, BOARD, DASHBOARD, REPORTS, SETTINGS],
  business_staff: [INBOX, TODAY, BOARD],
};

export const navLinksFor = (role: Role): NavLinkItem[] => NAV[role];

// The mobile bottom bar shows the daily-work screens; everything else lives under "More".
export const BOTTOM_NAV: NavLinkItem[] = [INBOX, TODAY, BOARD];

// Roles that get the bottom bar. Admins work across businesses, so they use the top menu.
export const hasBottomNav = (role: Role): boolean => role !== 'agency_admin';

export const moreLinksFor = (role: Role): NavLinkItem[] =>
  NAV[role].filter((link) => !BOTTOM_NAV.some((b) => b.to === link.to));
