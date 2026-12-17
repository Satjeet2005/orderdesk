import { useQuery } from '@tanstack/react-query';
import { http } from '../../api/http';

export interface PublicConfig {
  demoMode: boolean;
}

// One public boolean from the server: is this a demo deployment? Failing to ask means "not a demo"
// (the footer and banner simply stay away), never an error on screen.
export function useConfig(): PublicConfig {
  const query = useQuery({
    queryKey: ['config'],
    queryFn: async () => (await http.get<PublicConfig>('/config')).data,
    staleTime: 10 * 60_000,
    retry: false,
  });
  return { demoMode: query.data?.demoMode === true };
}
