import { api } from '../../api';
import type { Story } from '../../types';

/** Domain: the World Builder (lore entities, 3D worlds, maps, timeline). */
export const worldApi = {
  addEntity: (novelId: string, payload: { name: string; type: string; description?: string }) => api<Story>(`/novels/${encodeURIComponent(novelId)}/entities`, { method: 'POST', body: JSON.stringify(payload) }),
  worlds: (novelId: string) => api<{ worlds: unknown[] }>(`/novels/${encodeURIComponent(novelId)}/studio3d/worlds`),
  events: (novelId: string) => api<{ events: unknown[] }>(`/novels/${encodeURIComponent(novelId)}/events`),
};
