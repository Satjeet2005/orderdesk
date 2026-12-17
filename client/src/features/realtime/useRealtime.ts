import { useContext } from 'react';
import { RealtimeContext, type LiveMark } from './RealtimeContext';

export const useConnectionState = () => useContext(RealtimeContext).state;

export function useLiveMark(leadId: string): LiveMark | null {
  return useContext(RealtimeContext).marks.get(leadId) ?? null;
}
