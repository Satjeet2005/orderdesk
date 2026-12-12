import { QueryClient } from '@tanstack/react-query';
import axios from 'axios';

// Do not retry client errors (4xx): they will fail the same way again.
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (axios.isAxiosError(error) && error.response && error.response.status < 500) return false;
  return failureCount < 2;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry, staleTime: 30_000 } },
});
