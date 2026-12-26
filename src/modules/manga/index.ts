import { api } from '../../api';

/** Domain: the Manga Studio (storyboard → panels → export → publication). */
export const mangaApi = {
  projects: (novelId: string) => api<{ projects: unknown[] }>(`/novels/${encodeURIComponent(novelId)}/manga`),
  storyboard: (novelId: string, payload: { chapterId?: string; panels?: number }) => api<{ project: unknown }>(`/novels/${encodeURIComponent(novelId)}/manga/storyboard`, { method: 'POST', body: JSON.stringify(payload) }),
  publish: (novelId: string, projectId: string, published: boolean) => api<{ ok: boolean }>(`/novels/${encodeURIComponent(novelId)}/manga/${encodeURIComponent(projectId)}/publication`, { method: 'PATCH', body: JSON.stringify({ published }) }),
};
