import type { Story } from './types';
import { markDemoMutation } from './demo';

const tokenKey = 'inkverse.apiToken';
let memoryToken = '';

/**
 * Where the browser sends API requests.
 *
 * By default the frontend and the Node server share an origin, so `/api` is
 * correct. A static-only host (for example Vercel without an API rewrite) can
 * never answer `/api`; setting `VITE_API_BASE_URL` at build time points the
 * interface at a separately hosted server. Prefer a same-origin proxy in
 * production so account cookies keep working — see docs/VERCEL_DEPLOYMENT.md.
 */
const configuredBase = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const apiRoot = configuredBase
  ? (configuredBase.endsWith('/api') ? configuredBase : `${configuredBase}/api`)
  : '/api';

export const apiUrl = (path: string) => `${apiRoot}${path.startsWith('/') ? path : `/${path}`}`;

const unreachable = (detail: string, status = 0) => new ApiFailure(
  `The Inkverse server is not reachable from this page. ${detail} The workspace, accounts and reader need the Inkverse API; this address is serving only the interface.`,
  status,
  'api_unreachable',
);

export class ApiFailure extends Error {
  status: number;
  code: string;
  data: unknown;

  constructor(message: string, status = 0, code = 'api_error', data: unknown = {}) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

const isJsonResponse = (response: Response) => /\bapplication\/(?:[^;]+\+)?json\b/i.test(response.headers.get('content-type') || '');

async function request(url: string, options: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(apiUrl(url), { ...options, headers: headers(options.headers) });
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    throw unreachable('The request could not be completed.');
  }
}

async function payload(response: Response): Promise<any> {
  if (!isJsonResponse(response)) {
    const kind = (response.headers.get('content-type') || '').includes('text/html') ? 'an HTML page' : 'an unexpected response';
    throw unreachable(`It returned ${kind} instead of JSON (HTTP ${response.status}).`, response.status);
  }
  return response.json().catch(() => {
    throw unreachable(`The response was not valid JSON (HTTP ${response.status}).`, response.status);
  });
}

export const getApiToken = () => { try { return sessionStorage.getItem(tokenKey) || memoryToken; } catch { return memoryToken; } };
export const setApiToken = (token: string) => { memoryToken = token.trim(); try { memoryToken ? sessionStorage.setItem(tokenKey, memoryToken) : sessionStorage.removeItem(tokenKey); } catch {} };

const headers = (extra?: HeadersInit): HeadersInit => {
  const token = getApiToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
};

export async function api<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await request(url, options);
  const mutating = String(options.method || 'GET').toUpperCase() !== 'GET';
  if (response.status === 204) { if (mutating) markDemoMutation(); return {} as T; }
  const data = await payload(response);
  if (!response.ok) {
    // A serverless deployment can be missing its database/session secrets.
    // Surface the variable *names* the API already reports so the operator can
    // repair the deployment without digging through function logs. Values are
    // never included in this response.
    const missing = data?.code === 'deployment_unconfigured' && Array.isArray(data.missing)
      ? data.missing.filter((item: unknown) => typeof item === 'string').slice(0, 8)
      : [];
    const message = data?.error || 'Something went wrong. Please try again.';
    throw new ApiFailure(
      missing.length ? `${message} Missing: ${missing.join(', ')}.` : message,
      response.status,
      data?.code || 'api_error',
      data,
    );
  }
  if (mutating) markDemoMutation();
  return data as T;
}

async function failureMessage(response: Response, fallback: string) {
  try {
    const data = await payload(response);
    return data?.error || fallback;
  } catch (error: any) {
    if (error?.code === 'api_unreachable') throw error;
    return fallback;
  }
}

export async function downloadStory(id: string, title: string) {
  const response = await request(`/novels/${encodeURIComponent(id)}/export`);
  if (!response.ok) throw new Error(await failureMessage(response, 'Could not export your story.'));
  if ((response.headers.get('content-type') || '').includes('text/html')) {
    throw unreachable('It returned an HTML page instead of a story export.', response.status);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'story'}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadUrl(path: string, name: string) {
  const response = await request(path);
  if (!response.ok) throw new Error(await failureMessage(response, 'Could not download this file.'));
  const type = response.headers.get('content-type') || '';
  // JSON exports are real downloads; an HTML page is the static host's 404.
  if (type.includes('text/html')) {
    throw unreachable(`It returned an HTML page instead of a file (HTTP ${response.status}).`, response.status);
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const storyApi = (id: string, branchId?: string) => ({
  get: () => api<Story>(`/novels/${encodeURIComponent(id)}${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`),
  mutate: (path: string, method = 'POST', body: Record<string, any> = {}) => api<Story>(`/novels/${encodeURIComponent(id)}${path}`, { method, body: JSON.stringify({ ...body, ...(branchId ? { branchId } : {}) }) }),
});

/**
 * The browser's local calendar day (YYYY-MM-DD). Journal entries, streaks and
 * the dashboard's "words today" are calendar-day concepts: deriving them from
 * UTC (the naive `toISOString().slice(0, 10)`) dates an entry written at 08:00
 * in Tokyo to the previous day, and an evening entry in New York to tomorrow.
 */
export const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const dayOnly = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const dateLabel = (date: string) => new Date(dayOnly(date) ? `${date}T00:00:00` : date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const relativeDate = (date: string) => {
  if (dayOnly(date)) {
    // Compare calendar days, not elapsed hours: a day-only value has no time
    // zone, so parsing it as UTC midnight made "today" read as "Yesterday"
    // for everyone east of UTC.
    const days = Math.round((Date.parse(`${localDate()}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days < 7) return `${days} days ago`;
    return dateLabel(date);
  }
  const days = Math.round((Date.now() - new Date(date).getTime()) / 86400000);
  if (days <= 0) return 'Just now';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return dateLabel(date);
};
