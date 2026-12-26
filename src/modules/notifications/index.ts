import { api } from '../../api';

/** Domain: reader/writer notifications surfaced on the dashboard. */
export interface NotificationRow { id: string; message: string; read: boolean; created: string; kind?: string; }

export const notificationsApi = {
  list: (unreadOnly = false) => api<NotificationRow[]>(`/notifications${unreadOnly ? '?unread=1' : ''}`),
  markRead: (id: string) => api<{ ok: boolean }>(`/notifications/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ read: true }) }),
  markAllRead: () => api<{ ok: boolean }>('/notifications/read-all', { method: 'PATCH', body: '{}' }),
  remove: (id: string) => api<{ ok: boolean }>(`/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
