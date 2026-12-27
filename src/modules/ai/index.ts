import { api } from '../../api';

/** Domain: the AI creative engine's provider surface. */
export interface ProviderStatus { provider: string; text?: string; image?: string; models?: Record<string, string>; }

export const aiApi = {
  status: () => api<ProviderStatus>('/providers/status'),
  test: (payload: { text?: boolean; image?: boolean } = {}) => api<{ ok: boolean; detail?: string }>('/providers/test', { method: 'POST', body: JSON.stringify(payload) }),
};
