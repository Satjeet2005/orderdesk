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

export interface MenuItem {
  id: string;
  name: string;
  description?: string;
  category: string;
  price: number;
  isVeg: boolean;
  isAvailable: boolean;
  imageUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryCount {
  category: string;
  count: number;
}

export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'delivered' | 'cancelled';

export interface OrderItem {
  menuItemId: string;
  nameSnapshot: string;
  priceSnapshot: number;
  qty: number;
}

export interface StatusHistoryEntry {
  status: OrderStatus;
  at: string;
  by?: string;
}

export interface Order {
  id: string;
  customerId: string;
  items: OrderItem[];
  total: number;
  status: OrderStatus;
  statusHistory: StatusHistoryEntry[];
  readyAt?: string;
  paymentStatus: 'paid_mock';
  notes?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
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
