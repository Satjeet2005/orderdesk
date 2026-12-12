import type { Order, OrderStatus, Paginated } from '../types/api';
import { http } from './http';

export interface CreateOrderInput {
  items: { menuItemId: string; qty: number }[];
  notes?: string;
}

export interface MyOrdersQuery {
  status?: OrderStatus;
  page?: number;
  limit?: number;
}

// The same idempotencyKey must be reused when retrying one checkout attempt.
export async function createOrder(input: CreateOrderInput, idempotencyKey: string): Promise<Order> {
  const { data } = await http.post<Order>('/orders', input, {
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  return data;
}

export async function listMyOrders(params: MyOrdersQuery = {}): Promise<Paginated<Order>> {
  const { data } = await http.get<Paginated<Order>>('/orders/mine', { params });
  return data;
}

export async function getOrder(id: string): Promise<Order> {
  const { data } = await http.get<Order>(`/orders/${id}`);
  return data;
}

export async function cancelOrder(id: string): Promise<Order> {
  const { data } = await http.patch<Order>(`/orders/${id}/cancel`);
  return data;
}
