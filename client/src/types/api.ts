// Shapes returned by the API. All money is integer paise.

export type Role = 'agency_admin' | 'business_owner' | 'business_staff';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  agencyId: string;
  /** null for agency admins. */
  businessId: string | null;
  /** True until the user replaces a temporary password. */
  mustChangePassword: boolean;
  isDemoAccount: boolean;
}

export interface BusinessSummary {
  id: string;
  name: string;
  vertical: string;
  city: string | null;
  serviceAreas: string[];
  isArchived: boolean;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  data: T[];
  meta: PageMeta;
}

export interface ApiErrorDetail {
  path?: string;
  message: string;
  [key: string]: unknown;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
