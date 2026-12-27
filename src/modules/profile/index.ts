import { api } from '../../api';
import type { Preferences, Profile, ProfileUser } from './types';

export type { Preferences, Profile, ProfileUser } from './types';

/** Domain: user profiles and saved preferences. */
export interface ProfilePayload { user: ProfileUser; profile: Profile; preferences: Preferences; }

export const profileApi = {
  get: () => api<ProfilePayload>('/profile'),
  update: (patch: Partial<Profile>) => api<ProfilePayload>('/profile', { method: 'PATCH', body: JSON.stringify(patch) }),
  preferences: () => api<{ preferences: Preferences }>('/preferences'),
  savePreferences: (patch: Partial<Preferences>) => api<{ preferences: Preferences }>('/preferences', { method: 'PATCH', body: JSON.stringify(patch) }),
};

/** Merge helper so the client never sends a whole object it did not read. */
export const withPreference = <K extends keyof Preferences>(current: Preferences, group: K, value: Preferences[K]): Pick<Preferences, K> => ({ [group]: value } as Pick<Preferences, K>);

/**
 * Apply saved preferences to the local storage keys the rest of the app reads.
 *
 * The reader keeps its own controls (font/typeface/line) in localStorage, so
 * preferences are pushed once per change — a marker records the exact payload
 * that was applied. That way a reader's own tweaks on this device survive the
 * next load, while a fresh device or a server-side change is picked up.
 */
export const syncPreferences = (preferences: Preferences): void => {
  try {
    const marker = 'inkverse.prefs.applied';
    const payload = JSON.stringify(preferences);
    if (localStorage.getItem(marker) === payload) return;
    localStorage.setItem('inkverse.reader.font', String(preferences.reader.fontSize));
    localStorage.setItem('inkverse.reader.typeface', preferences.reader.fontFamily);
    localStorage.setItem('inkverse.reader.line', String(Math.round(preferences.reader.lineHeight * 100)));
    localStorage.setItem('inkverse.dailyGoal', String(preferences.writing.dailyGoal));
    localStorage.setItem(marker, payload);
  } catch {
    /* Private-mode storage failures must never break the dashboard. */
  }
};

/** Persist a partial preference patch and apply it locally. */
export const savePreferences = async (patch: Partial<Preferences>): Promise<Preferences> => {
  const { preferences } = await profileApi.savePreferences(patch);
  syncPreferences(preferences);
  return preferences;
};
