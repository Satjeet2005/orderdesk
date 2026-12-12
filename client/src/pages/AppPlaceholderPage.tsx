import { useQuery } from '@tanstack/react-query';
import { listBusinesses } from '../api/businesses';
import { PlaceholderPage } from '../components/PlaceholderPage';
import { useSelectedBusiness } from '../features/app/useSelectedBusiness';

// A page under /app that is not built yet. It already shows which business it is for, so the
// business switcher and the URL rule can be seen working.
export function AppPlaceholderPage({
  title,
  needsBusiness,
}: {
  title: string;
  needsBusiness: boolean;
}) {
  const { businessId } = useSelectedBusiness();
  const query = useQuery({ queryKey: ['businesses', 'list'], queryFn: listBusinesses });
  const business = query.data?.find((b) => b.id === businessId);

  return (
    <>
      <PlaceholderPage title={title} />
      {needsBusiness && (
        <p className="mt-4 text-sm text-gray-700" data-testid="business-note">
          {business
            ? `Business: ${business.name}`
            : businessId
              ? 'Business: unknown'
              : 'Choose a business in the switcher to see its data.'}
        </p>
      )}
    </>
  );
}
