import type { CategoryCount, MenuItem, Paginated } from '../types/api';
import { http } from './http';

export interface MenuQuery {
  category?: string;
  veg?: boolean;
  q?: string;
  page?: number;
  limit?: number;
}

export async function listMenu(params: MenuQuery = {}): Promise<Paginated<MenuItem>> {
  const { data } = await http.get<Paginated<MenuItem>>('/menu', { params });
  return data;
}

export async function listCategories(): Promise<CategoryCount[]> {
  const { data } = await http.get<{ data: CategoryCount[] }>('/menu/categories');
  return data.data;
}

export async function getMenuItem(id: string): Promise<MenuItem> {
  const { data } = await http.get<MenuItem>(`/menu/${id}`);
  return data;
}
