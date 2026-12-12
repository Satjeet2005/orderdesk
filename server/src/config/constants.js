import { env } from './env.js';

// The product name lives here so it can be changed in one place.
export const APP_NAME = env.APP_NAME;

export const ROLES = ['agency_admin', 'business_owner', 'business_staff'];
export const BUSINESS_ROLES = ['business_owner', 'business_staff'];

// PRD 2.2 as data: capability -> roles that have it. Routes and services ask for a capability
// by name instead of listing roles, so the matrix lives in exactly one place.
// "Own scope" limits (an owner only reaches their own business) are enforced by tenancy.js.
export const CAPABILITIES = {
  'business:view': ['agency_admin', 'business_owner', 'business_staff'],
  'business:create': ['agency_admin'],
  'business:archive': ['agency_admin'],
  'business:configure': ['agency_admin', 'business_owner'],
  'users:manage': ['agency_admin', 'business_owner'],
  'leads:work': ['agency_admin', 'business_owner', 'business_staff'],
  'leads:triage': ['agency_admin', 'business_owner'],
  'leads:delete': ['agency_admin', 'business_owner'],
  'analytics:view': ['agency_admin', 'business_owner'],
  'reports:manage': ['agency_admin', 'business_owner'],
  'spend:manage': ['agency_admin', 'business_owner'],
};
