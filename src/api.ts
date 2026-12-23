import type { Story } from './types';
export async function api<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${url}`, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data as T;
}
export const storyApi = (id: string, branchId?: string) => ({
  get: () => api<Story>(`/novels/${id}${branchId ? `?branchId=${branchId}` : ''}`),
  mutate: (path: string, method = 'POST', body: Record<string, any> = {}) => api<Story>(`/novels/${id}${path}`, { method, body: JSON.stringify({ ...body, branchId }) }),
});
export const dateLabel = (date: string) => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const relativeDate = (date: string) => { const days = Math.round((Date.now() - new Date(date).getTime()) / 86400000); if (days <= 0) return 'Just now'; if (days === 1) return 'Yesterday'; if (days < 7) return `${days} days ago`; return dateLabel(date); };
