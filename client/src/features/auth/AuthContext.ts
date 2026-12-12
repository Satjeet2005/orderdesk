import { createContext } from 'react';
import type { User } from '../../types/api';

export interface AuthContextValue {
  user: User | null;
  /** True until the first silent session restore finishes. */
  isLoading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
