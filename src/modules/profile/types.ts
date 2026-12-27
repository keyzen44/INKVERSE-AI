/**
 * Shared preference/profile types (mirrors server/foundation.js).
 * The server validates every field; these types keep the client honest.
 */
export type ThemePreference = 'dark' | 'light';

export interface ReaderPreferences {
  fontFamily: 'serif' | 'sans';
  fontSize: number;
  lineHeight: number;
  measure: number;
}

export interface WritingPreferences {
  dailyGoal: number;
  autosave: boolean;
}

export interface DashboardPreferences {
  continueWriting: boolean;
  characters: boolean;
  worlds: boolean;
  journal: boolean;
  reading: boolean;
  saved: boolean;
  notifications: boolean;
}

export interface Preferences {
  theme: ThemePreference;
  reader: ReaderPreferences;
  writing: WritingPreferences;
  dashboard: DashboardPreferences;
}

export interface Profile {
  name: string;
  penName: string;
  bio: string;
  pronouns: string;
  website: string;
  avatarUrl: string;
}

export interface ProfileUser extends Profile {
  id: string;
  email: string;
  role: 'writer' | 'reader' | 'both';
  verified?: boolean;
  created?: string | null;
}
