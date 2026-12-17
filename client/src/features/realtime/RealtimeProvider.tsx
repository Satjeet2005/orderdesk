import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../auth/useAuth';
import { useSelectedBusiness } from '../app/useSelectedBusiness';
import { classifyEvent, refetchAll, refetchFor } from './applyEvent';
import {
  createController,
  defaultSocketFactory,
  type ConnectionState,
  type SocketFactory,
} from './controller';
import { RealtimeContext, type LiveMark } from './RealtimeContext';
import { freshAccessToken } from './token';

interface Props {
  children: ReactNode;
  /** Tests pass a mock; the app uses the real client. */
  socketFactory?: SocketFactory;
  /** Events arriving close together become one refetch. */
  flushMs?: number;
  /** How long a row stays marked as new or updated. */
  markMs?: number;
}

const announcement = (fresh: number, changed: number): string => {
  const parts: string[] = [];
  if (fresh > 0) parts.push(fresh === 1 ? 'New lead received' : `${fresh} new leads received`);
  if (changed > 0)
    parts.push(changed === 1 ? 'A lead was updated' : `${changed} leads were updated`);
  return parts.join('. ');
};

// Owns the live connection for the signed-in user and the business on screen. It is torn down and
// rebuilt when either changes (so a socket never outlives the business it was opened for), and
// closed on logout. What it hears only ever causes a refetch through the normal API.
export function RealtimeProvider({
  children,
  socketFactory = defaultSocketFactory,
  flushMs = 250,
  markMs = 8000,
}: Props) {
  const { user } = useAuth();
  const { businessId } = useSelectedBusiness();
  const queryClient = useQueryClient();
  const [state, setState] = useState<ConnectionState>('idle');
  const [marks, setMarks] = useState<ReadonlyMap<string, LiveMark>>(new Map());
  const [said, setSaid] = useState('');
  const factoryRef = useRef(socketFactory);
  useEffect(() => {
    factoryRef.current = socketFactory;
  });

  const userId = user?.id ?? null;
  const allowed = Boolean(user) && user?.mustChangePassword !== true;
  const target = allowed ? businessId : null;

  useEffect(() => {
    if (!userId || !target) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const pending = new Set<string>();
    let flush: ReturnType<typeof setTimeout> | null = null;
    let fresh = 0;
    let changed = 0;
    let sayTimer: ReturnType<typeof setTimeout> | null = null;

    const mark = (leadId: string, kind: LiveMark['kind']) => {
      setMarks((current) => {
        const next = new Map(current);
        // A lead that arrived a moment ago stays "new" even if it is then updated.
        next.set(leadId, {
          kind: current.get(leadId)?.kind === 'new' ? 'new' : kind,
          at: Date.now(),
        });
        return next;
      });
      const t = setTimeout(() => {
        timers.delete(t);
        setMarks((current) => {
          if (!current.has(leadId)) return current;
          const next = new Map(current);
          next.delete(leadId);
          return next;
        });
      }, markMs);
      timers.add(t);
    };

    const say = () => {
      setSaid(announcement(fresh, changed));
      if (sayTimer) clearTimeout(sayTimer);
      sayTimer = setTimeout(() => {
        fresh = 0;
        changed = 0;
        setSaid('');
      }, 5000);
    };

    const controller = createController({
      factory: (url, options) => factoryRef.current(url, options),
      url: import.meta.env.VITE_SOCKET_URL || undefined,
      getToken: () => freshAccessToken(),
      onState: setState,
      onReconnect: () => refetchAll(queryClient, target),
      onEvent: (name, payload) => {
        const applied = classifyEvent(target, name, payload);
        if (!applied) return; // another business, or not an event we understand
        pending.add(applied.leadId);
        flush ??= setTimeout(() => {
          flush = null;
          const ids = [...pending];
          pending.clear();
          refetchFor(queryClient, target, ids);
        }, flushMs);
        mark(applied.leadId, applied.kind);
        if (applied.kind === 'new') fresh += 1;
        else changed += 1;
        say();
      },
    });
    controller.start();
    return () => {
      controller.stop();
      if (flush) clearTimeout(flush);
      if (sayTimer) clearTimeout(sayTimer);
      timers.forEach(clearTimeout);
      setMarks(new Map());
      setSaid('');
      setState('idle');
    };
  }, [userId, target, queryClient, flushMs, markMs]);

  const value = useMemo(
    () => ({ state: userId && target ? state : ('idle' as const), marks }),
    [state, marks, userId, target],
  );

  return (
    <RealtimeContext.Provider value={value}>
      {children}
      {/* Polite: never interrupts. Says how many, never who. */}
      <div role="status" aria-live="polite" className="sr-only" data-testid="live-announcer">
        {said}
      </div>
    </RealtimeContext.Provider>
  );
}
