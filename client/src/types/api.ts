// Shapes returned by the API. All money is integer paise.

export type Role = 'customer' | 'staff' | 'owner';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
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
