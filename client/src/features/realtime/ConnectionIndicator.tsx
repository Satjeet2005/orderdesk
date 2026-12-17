import { useConnectionState } from './useRealtime';

const TEXT = {
  connecting: { label: 'Connecting…', mark: '◌', tone: 'text-gray-700' },
  live: { label: 'Live', mark: '●', tone: 'text-green-900' },
  reconnecting: { label: 'Reconnecting…', mark: '◌', tone: 'text-amber-900' },
  offline: {
    label: 'Offline: live updates are paused',
    mark: '✕',
    tone: 'text-red-900',
  },
} as const;

// A word and a shape, never colour alone. Hidden when there is nothing to connect to.
export function ConnectionIndicator() {
  const state = useConnectionState();
  if (state === 'idle') return null;
  const t = TEXT[state];
  return (
    <p role="status" className={`text-xs font-medium ${t.tone}`} data-testid="connection">
      <span aria-hidden="true">{t.mark} </span>
      {t.label}
    </p>
  );
}
