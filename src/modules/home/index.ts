import { api, localDate } from '../../api';
import type { Preferences, ProfileUser } from '../profile/types';

/** Domain: the personalised dashboard ("home") and its recent-activity feed. */
export interface StoryCard {
  id: string; title: string; genre: string; cover: string; description: string;
  updated: string | null; branchId: string; chapters: number; words: number;
  characters: number; visibility: 'private' | 'unlisted' | 'public'; published: boolean;
}
export interface ContinueWriting {
  novelId: string; novelTitle: string; branchId: string; chapterId: string | null;
  chapterTitle: string; chapterNumber: number; chapters: number; words: number;
  updated: string | null; dailyGoal: number; remaining: number;
}
export interface CharacterCard { id: string; name: string; role: string; avatar: string; novelId: string; novelTitle: string; }
export interface WorldCard { id: string; name: string; kind: string; detail: string; novelId: string; novelTitle: string; }
export interface ReadingCard {
  novelId: string; title: string; cover: string; author: string; chapterId: string | null;
  chapterTitle: string; chapters: number; progress: number; bookmarked: boolean;
  updated: string | null; readable: boolean; collection?: string;
}
export interface DashboardPayload {
  user: Partial<ProfileUser> & { id: string; name: string; role: string };
  accountMode: boolean;
  preferences: Preferences;
  greeting: string;
  continueWriting: ContinueWriting | null;
  recentStories: StoryCard[];
  characters: { enabled: boolean; count: number; recent: CharacterCard[] };
  worlds: { enabled: boolean; count: number; recent: WorldCard[] };
  reading: { enabled: boolean; history: ReadingCard[]; saved: ReadingCard[]; count: number };
  journal: { enabled: boolean; count: number; streak: number; thisWeek: number; latest: { id: string; title: string; date: string | null; mood: string; privacy: string } | null };
  notifications: { enabled: boolean; unread: number; latest: { id: string; message: string; read: boolean; created: string | null; kind: string }[] };
  stats: { stories: number; chapters: number; words: number; characters: number; worlds: number; mangaPanels: number; journalEntries: number; reading: number };
  recentActivity: { id: string; kind: string; refId: string | null; novelId: string | null; label: string; created: string }[];
  empty: { stories: boolean; characters: boolean; worlds: boolean; reading: boolean; journal: boolean; notifications: boolean };
}

export type ActivityKind = 'story' | 'chapter' | 'character' | 'world' | 'journal' | 'reader' | 'manga';

export const homeApi = {
  dashboard: () => api<DashboardPayload>(`/dashboard?today=${localDate()}`),
  activity: (limit = 8) => api<{ events: { id: string; kind: ActivityKind; refId: string | null; novelId: string | null; label: string; created: string }[] }>(`/activity?limit=${limit}`),
  record: (event: { kind: ActivityKind; refId?: string | null; novelId?: string | null; chapterId?: string | null; label?: string }) => api<{ ok: true }>('/activity', { method: 'POST', body: JSON.stringify(event) }),
  clear: () => api<{ ok: true }>('/activity', { method: 'DELETE' }),
};

/** Fire-and-forget activity tracking: navigation must never fail because of it. */
export const track = (event: Parameters<typeof homeApi.record>[0]) => { homeApi.record(event).catch(() => {}); };
