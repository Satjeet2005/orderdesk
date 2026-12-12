import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { listBusinesses } from '../../api/businesses';
import { useAuth } from '../auth/useAuth';
import { useSelectedBusiness } from './useSelectedBusiness';

// Agency admins only. The choice lives in the URL (?b=<id>), not in component state.
export function BusinessSwitcher() {
  const { user } = useAuth();
  const { businessId, select, canSwitch } = useSelectedBusiness();
  const selectId = useId();

  const query = useQuery({
    queryKey: ['businesses', 'list'],
    queryFn: listBusinesses,
    enabled: canSwitch && Boolean(user),
  });

  if (!canSwitch) return null;

  const businesses = query.data ?? [];
  const known = businesses.some((b) => b.id === businessId);
  // A link may name a business that is not in this agency: show "none chosen" and say so.
  const unknown = Boolean(businessId) && query.isSuccess && !known;

  return (
    <div className="text-sm">
      <label htmlFor={selectId} className="mr-2 font-medium text-gray-800">
        Business
      </label>
      <select
        id={selectId}
        value={known ? (businessId ?? '') : ''}
        disabled={query.isPending}
        onChange={(e) => select(e.target.value || null)}
        className="rounded-md border border-gray-300 bg-white px-2 py-1"
      >
        <option value="">{query.isPending ? 'Loading businesses…' : 'Choose a business'}</option>
        {businesses.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      {query.isError && (
        <span role="alert" className="ml-2 text-red-700">
          Could not load businesses.{' '}
          <button type="button" onClick={() => void query.refetch()} className="underline">
            Retry
          </button>
        </span>
      )}
      {unknown && (
        <span role="status" className="ml-2 text-red-700">
          That business is not in your agency.
        </span>
      )}
    </div>
  );
}
