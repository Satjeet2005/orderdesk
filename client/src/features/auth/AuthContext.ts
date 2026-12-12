import { createContext } from 'react';
import type { ChangePasswordInput, RegisterAgencyInput } from '../../api/auth';
import type { User } from '../../types/api';

export interface AuthContextValue {
  user: User | null;
  /** True until the first silent session restore finishes. */
  isLoading: boolean;
  login: (email: string, password: string) => Promise<User>;
  /** Creates an agency and its first admin, and logs that admin in. */
  register: (input: RegisterAgencyInput) => Promise<User>;
  /** Replaces the password (ending other sessions) and continues with a fresh session. */
  changePassword: (input: ChangePasswordInput) => Promise<User>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
