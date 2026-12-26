import { api } from '../../api';

/** Domain: public discovery and the reader's own library. */
export interface PublicStory { id: string; title: string; author: string; cover: string; genres?: string[]; chapters?: number; }
export interface LibraryEntry { novelId: string; title: string; cover: string; author: string; progress: number; bookmarked: boolean; updated: string | null; }

export const readerApi = {
  discover: (query: { q?: string; genre?: string; sort?: string; format?: string; page?: number } = {}) => {
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== '') as [string, string][]);
    const suffix = params.toString();
    return api<{ stories: PublicStory[]; total?: number; page?: number }>(`/reader${suffix ? `?${suffix}` : ''}`);
  },
  library: () => api<{ library: LibraryEntry[] }>('/reader-library'),
  bookmark: (novelId: string, bookmarked: boolean, chapterId?: string) => api<{ ok: boolean }>(`/reader/${encodeURIComponent(novelId)}/library`, { method: 'POST', body: JSON.stringify({ bookmarked, ...(chapterId ? { chapterId } : {}) }) }),
};
