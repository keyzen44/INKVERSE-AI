import { api } from '../../api';
import type { ProfileUser } from '../profile/types';

/** Domain: authentication, sessions and credentials. */
export interface AccountStatus { enabled: boolean; recovery: boolean; verification?: boolean; }
export interface SessionRow { hashPrefix: string; current: boolean; created: string | null; expires: number; }

export const authApi = {
  status: () => api<AccountStatus>('/account/status'),
  me: () => api<{ user: ProfileUser | null }>('/account'),
  login: (email: string, password: string) => api<{ user: ProfileUser }>('/account/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (payload: { name: string; email: string; password: string; role: string; penName?: string }) => api<{ user: ProfileUser }>('/account/register', { method: 'POST', body: JSON.stringify(payload) }),
  logout: () => api<{ ok: true }>('/account/logout', { method: 'POST', body: '{}' }),
  logoutAll: () => api<{ ok: true }>('/account/logout-all', { method: 'POST', body: '{}' }),
  recover: (email: string) => api<{ ok: true; developmentToken?: string }>('/account/recover', { method: 'POST', body: JSON.stringify({ email }) }),
  reset: (token: string, password: string) => api<{ ok: true }>('/account/reset', { method: 'POST', body: JSON.stringify({ token, password }) }),
  verify: (token: string) => api<{ ok: true; verified: boolean }>('/account/verify', { method: 'POST', body: JSON.stringify({ token }) }),
  resendVerification: () => api<{ ok: true; developmentToken?: string }>('/account/resend-verification', { method: 'POST', body: '{}' }),
  sessions: () => api<{ sessions: SessionRow[] }>('/account/sessions'),
  revokeSession: (hashPrefix: string) => api<{ ok: true }>('/account/sessions/revoke', { method: 'POST', body: JSON.stringify({ hashPrefix }) }),
  updateAccount: (patch: Record<string, unknown>) => api<{ user: ProfileUser }>('/account', { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteAccount: (password: string) => api<{ ok: true }>('/account', { method: 'DELETE', body: JSON.stringify({ password }) }),
};
