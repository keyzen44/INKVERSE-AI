import type { Story } from './types';
const tokenKey = 'inkverse.apiToken';
let memoryToken = '';
export const getApiToken = () => { try { return sessionStorage.getItem(tokenKey) || memoryToken; } catch { return memoryToken; } };
export const setApiToken = (token: string) => { memoryToken = token.trim(); try { memoryToken ? sessionStorage.setItem(tokenKey, memoryToken) : sessionStorage.removeItem(tokenKey); } catch {} };
const headers = (extra?: HeadersInit): HeadersInit => { const token = getApiToken(); return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra }; };
export async function api<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${url}`, { ...options, headers: headers(options.headers) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(data.error || 'Something went wrong. Please try again.'); Object.assign(error, { status: response.status, data }); throw error; }
  return data as T;
}
export async function downloadStory(id: string, title: string) {
  const response = await fetch(`/api/novels/${encodeURIComponent(id)}/export`, { headers: headers() });
  if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Could not export your story.'); }
  const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'story'}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function downloadUrl(path: string, name: string) { const response = await fetch(`/api${path}`, { headers: headers() }); if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Could not download this file.'); } const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
export const storyApi = (id: string, branchId?: string) => ({
  get: () => api<Story>(`/novels/${encodeURIComponent(id)}${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`),
  mutate: (path: string, method = 'POST', body: Record<string, any> = {}) => api<Story>(`/novels/${encodeURIComponent(id)}${path}`, { method, body: JSON.stringify({ ...body, ...(branchId ? { branchId } : {}) }) }),
});
export const dateLabel = (date: string) => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const relativeDate = (date: string) => { const days = Math.round((Date.now() - new Date(date).getTime()) / 86400000); if (days <= 0) return 'Just now'; if (days === 1) return 'Yesterday'; if (days < 7) return `${days} days ago`; return dateLabel(date); };
