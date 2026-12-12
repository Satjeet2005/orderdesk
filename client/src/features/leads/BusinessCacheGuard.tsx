import { useSelectedBusiness } from '../app/useSelectedBusiness';
import { useClearLeadsOnBusinessChange } from './hooks';

// No UI: clears cached leads whenever the selected business changes.
export function BusinessCacheGuard() {
  const { businessId } = useSelectedBusiness();
  useClearLeadsOnBusinessChange(businessId);
  return null;
}
