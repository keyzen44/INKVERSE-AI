import { api } from '../../api';
import type { Story } from '../../types';

/** Domain: the Writer Studio's story-level operations. */
export interface NovelSummaryRow { id: string; title: string; genre: string; cover: string; updated: string; branchCount: number; }

export const writerApi = {
  list: () => api<NovelSummaryRow[]>('/novels'),
  get: (id: string) => api<Story>(`/novels/${encodeURIComponent(id)}`),
  create: (payload: { title: string; genre?: string; description?: string }) => api<Story>('/novels', { method: 'POST', body: JSON.stringify(payload) }),
  addChapter: (id: string, payload: { title: string; content?: string }) => api<Story>(`/novels/${encodeURIComponent(id)}/chapters`, { method: 'POST', body: JSON.stringify(payload) }),
  exportStory: (id: string) => api<Record<string, unknown>>(`/novels/${encodeURIComponent(id)}/export`),
};
