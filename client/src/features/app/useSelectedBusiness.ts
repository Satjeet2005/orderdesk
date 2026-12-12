import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/useAuth';

export const BUSINESS_PARAM = 'b';

/**
 * Which business the app is showing.
 * - agency_admin: whatever `?b=<id>` says (null = none chosen yet). Changing it PUSHES a history
 *   entry, so links are shareable and the back button returns to the previous business.
 * - business roles: always their own business. `?b=` is ignored, so a crafted link cannot point
 *   them elsewhere (the API would answer 404 anyway; this keeps the UI honest too).
 */
export function useSelectedBusiness() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();

  const isAdmin = user?.role === 'agency_admin';
  const requested = params.get(BUSINESS_PARAM);
  const businessId = isAdmin ? requested || null : (user?.businessId ?? null);

  const select = useCallback(
    (id: string | null) => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (id) next.set(BUSINESS_PARAM, id);
        else next.delete(BUSINESS_PARAM);
        return next;
      });
    },
    [setParams],
  );

  return { businessId, select, canSwitch: isAdmin };
}
