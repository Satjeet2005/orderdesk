import { createContext } from 'react';
import type { ConnectionState } from './controller';

export interface LiveMark {
  kind: 'new' | 'updated';
  at: number;
}

export interface RealtimeValue {
  state: ConnectionState;
  /** Leads that just arrived or changed, for a few seconds. */
  marks: ReadonlyMap<string, LiveMark>;
}

export const RealtimeContext = createContext<RealtimeValue>({
  state: 'idle',
  marks: new Map(),
});
