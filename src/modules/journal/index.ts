import { api, localDate } from '../../api';

/** Domain: the private journal (owner-scoped, consent-gated AI reflection). */
export interface JournalEntry { id: string; title: string; content: string; date: string; tags: string[]; mood: string; privacy: 'private' | 'shared' | 'public'; shares?: string[]; aiConsent?: boolean; }

export const journalApi = {
  list: () => api<JournalEntry[]>('/journal'),
  create: (payload: Partial<JournalEntry>) => api<JournalEntry>('/journal', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id: string, patch: Partial<JournalEntry>) => api<JournalEntry>(`/journal/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  remove: (id: string) => api<{ ok: true }>(`/journal/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  stats: () => api<{ total: number; currentStreak: number; longestStreak: number; thisWeek: number }>(`/journal/stats?today=${localDate()}`),
};
