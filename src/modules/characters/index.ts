import { api } from '../../api';
import type { Story } from '../../types';

/** Domain: the Character Lab (profiles, relationships, 3D studio, consistency). */
export const charactersApi = {
  add: (novelId: string, payload: { name: string; role?: string; description?: string }) => api<Story>(`/novels/${encodeURIComponent(novelId)}/entities`, { method: 'POST', body: JSON.stringify({ type: 'Character', ...payload }) }),
  chat: (novelId: string, characterId: string, message: string, mode = 'In Character') => api<{ answer: string }>(`/novels/${encodeURIComponent(novelId)}/chat`, { method: 'POST', body: JSON.stringify({ characterId, message, mode }) }),
  relationships: (novelId: string) => api<{ relationships: unknown[] }>(`/novels/${encodeURIComponent(novelId)}/relationships`),
};
