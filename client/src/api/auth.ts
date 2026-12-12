import type { AuthResponse, User } from '../types/api';
import { http } from './http';

// Auth endpoints never trigger refresh-and-retry: a 401 here is a real answer.
const noRefresh = { skipAuthRefresh: true } as const;

export interface RegisterAgencyInput {
  name: string;
  agencyName: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export async function registerAgency(input: RegisterAgencyInput): Promise<AuthResponse> {
  const { data } = await http.post<AuthResponse>('/auth/register-agency', input, noRefresh);
  return data;
}

export async function login(input: LoginInput): Promise<AuthResponse> {
  const { data } = await http.post<AuthResponse>('/auth/login', input, noRefresh);
  return data;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

// Not "noRefresh": a stale access token should refresh and retry like any logged-in call.
export async function changePassword(input: ChangePasswordInput): Promise<AuthResponse> {
  const { data } = await http.post<AuthResponse>('/auth/change-password', input);
  return data;
}

export async function logout(): Promise<void> {
  await http.post('/auth/logout', null, noRefresh);
}

export async function getMe(): Promise<User> {
  const { data } = await http.get<{ user: User }>('/auth/me');
  return data.user;
}
