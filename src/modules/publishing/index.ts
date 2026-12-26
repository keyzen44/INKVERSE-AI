import { api } from '../../api';

/** Domain: publication scopes (private / unlisted / public / scheduled / serialized). */
export interface PublicationState { visibility: 'private' | 'unlisted' | 'public'; chapters: Record<string, { published?: boolean; publishAt?: string | null }>; publishedAt?: string | null; }

export const publishingApi = {
  get: (novelId: string) => api<PublicationState>(`/novels/${encodeURIComponent(novelId)}/publication`),
  save: (novelId: string, patch: Partial<PublicationState>) => api<PublicationState>(`/novels/${encodeURIComponent(novelId)}/publication`, { method: 'PATCH', body: JSON.stringify(patch) }),
};
