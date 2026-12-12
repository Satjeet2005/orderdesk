import { createContext } from 'react';

export type ToastType = 'info' | 'success' | 'error';

export interface ToastContextValue {
  /** Shows a toast and returns its id. */
  showToast: (message: string, type?: ToastType) => number;
  dismissToast: (id: number) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);
