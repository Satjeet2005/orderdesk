import type { Role } from '../../types/api';

// UI only (the API enforces it): deleting a lead (erasure) is for owners and admins.
export const canDeleteLeads = (role: Role): boolean => role !== 'business_staff';

// UI only (the API enforces it): re-running the AI analysis and the integrations page are for
// owners and admins; staff never see either.
export const canRerunAi = (role: Role): boolean => role !== 'business_staff';
export const canConfigure = (role: Role): boolean => role !== 'business_staff';
