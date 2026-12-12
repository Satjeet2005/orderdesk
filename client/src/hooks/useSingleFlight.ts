import { useCallback, useRef } from 'react';

// Wraps an async action so it cannot run twice at the same time. A disabled submit button is
// the visible guard; this is the real one (Enter key, scripted submits, fast double clicks
// that land before React re-renders).
export function useSingleFlight() {
  const running = useRef(false);

  return useCallback(async (action: () => Promise<void>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    try {
      await action();
    } finally {
      running.current = false;
    }
  }, []);
}
