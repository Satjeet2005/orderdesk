import { NavLink } from 'react-router-dom';
import { BUSINESS_PARAM, useSelectedBusiness } from '../features/app/useSelectedBusiness';

const TABS = [
  { to: '/app/settings/form', label: 'Enquiry form' },
  { to: '/app/settings/integrations', label: 'Integrations' },
];

// Owner and admin pages only (the routes enforce it). Admins carry the chosen business along.
export function SettingsTabs() {
  const { businessId, canSwitch } = useSelectedBusiness();
  const withBusiness = (to: string) =>
    canSwitch && businessId ? `${to}?${BUSINESS_PARAM}=${businessId}` : to;
  return (
    <nav aria-label="Settings" className="mb-3 flex flex-wrap gap-2">
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={withBusiness(t.to)}
          className={({ isActive }) =>
            `min-h-[44px] rounded px-3 py-2 text-sm font-medium ${isActive ? 'bg-orange-100 font-semibold text-orange-900 underline underline-offset-4' : 'text-gray-700 hover:bg-gray-100'}`
          }
        >
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
