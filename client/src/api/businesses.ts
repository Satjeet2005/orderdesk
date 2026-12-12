import type { BusinessSummary, Paginated } from '../types/api';
import { http } from './http';

// The API caps a page at 100; an agency switcher never needs more than that in Sprint 0.
export async function listBusinesses(): Promise<BusinessSummary[]> {
  const { data } = await http.get<Paginated<BusinessSummary>>('/businesses', {
    params: { limit: 100 },
  });
  return data.data;
}
