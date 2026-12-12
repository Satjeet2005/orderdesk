import type { Role } from '../../types/api';

// UI only (the API enforces it): deleting a lead (erasure) is for owners and admins.
export const canDeleteLeads = (role: Role): boolean => role !== 'business_staff';
