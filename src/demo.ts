/*
 * Browser-local demo bootstrap.
 *
 * The API announces demo mode in /api/health. When that happens the frontend
 * keeps a snapshot of the public story documents in localStorage and restores
 * it into the temporary Vercel function after a cold start. It also refreshes
 * that snapshot after every successful mutation.
 *
 * This is deliberately *not* a cloud persistence layer. The snapshot never
 * contains accounts, sessions, journal payloads, uploads, or tokens, and the
 * demo banner tells the user that edits can reset when the function sleeps or
 * another instance serves the request.
 */

const SNAPSHOT_KEY = 'inkverse.demo.snapshot.v1';
const configuredBase = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const apiRoot = configuredBase
  ? (configuredBase.endsWith('/api') ? configuredBase : `${configuredBase}/api`)
  : '/api';

type DemoSnapshot = { savedAt: string | null; novels: unknown[] };

let active = false;
let initialization: Promise<boolean> | null = null;
let backupTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(value: boolean) => void>();

function announce(value: boolean) {
  active = value;
  for (const listener of listeners) {
    try { listener(value); } catch { /* a UI listener must not break boot */ }
  }
}

export function isDemoActive() {
  return active;
}

export function subscribeDemo(listener: (value: boolean) => void) {
  listeners.add(listener);
  listener(active);
  return () => { listeners.delete(listener); };
}

const demoUrl = (path: string) => `${apiRoot}${path.startsWith('/') ? path : `/${path}`}`;

async function jsonFetch(url: string, options: RequestInit = {}) {
  const response = await fetch(demoUrl(url), {
    ...options,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
  });
  if (!response.ok) throw new Error(`Demo request failed (${response.status}).`);
  return response.json();
}

function readSnapshot(): DemoSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.novels) && parsed.novels.length ? parsed : null;
  } catch {
    return null;
  }
}

function writeSnapshot(value: DemoSnapshot) {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(value));
  } catch {
    // Quota or a disabled storage API: the demo still works for this page,
    // but the banner stays honest about not being a durable backup.
  }
}

/** Save the current seeded/demo stories from the function into this browser. */
export async function persistDemoSnapshot() {
  if (!active) return;
  try {
    const exported = await jsonFetch('/demo/export');
    if (!Array.isArray(exported?.novels) || !exported.novels.length) return;
    writeSnapshot({ savedAt: typeof exported.savedAt === 'string' ? exported.savedAt : null, novels: exported.novels });
  } catch {
    // A sleeping/unavailable function must not break the UI. The next
    // successful mutation schedules another attempt.
  }
}

/** Debounced snapshot refresh after a mutating API call. */
export function markDemoMutation() {
  if (!active) return;
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = setTimeout(() => { backupTimer = null; persistDemoSnapshot(); }, 450);
}

async function initialize() {
  try {
    const health = await jsonFetch('/health');
    if (health?.mode !== 'demo') return false;
    announce(true);
    document.documentElement.dataset.inkverseDemo = 'true';

    const local = readSnapshot();
    let remote: DemoSnapshot | null = null;
    try {
      const exported = await jsonFetch('/demo/export');
      if (Array.isArray(exported?.novels)) remote = { savedAt: exported.savedAt || null, novels: exported.novels };
    } catch { /* still try to restore the browser copy */ }

    const localTime = local?.savedAt ? Date.parse(local.savedAt) : NaN;
    const remoteTime = remote?.savedAt ? Date.parse(remote.savedAt) : NaN;
    const localIsNewer = Boolean(local?.novels?.length) && (Number.isNaN(remoteTime) || (!Number.isNaN(localTime) && localTime > remoteTime));
    if (localIsNewer) {
      try {
        // The server validates the shape/size and only replaces the public
        // novels document; accounts, journals, files and tokens are untouched.
        await jsonFetch('/demo/import', { method: 'POST', body: JSON.stringify({ novels: local!.novels }) });
      } catch {
        // A stale or oversized snapshot is ignored rather than blocking boot.
      }
    }
    await persistDemoSnapshot();
    return true;
  } catch {
    announce(false);
    return false;
  }
}

/**
 * Resolve once the runtime has been classified. Safe to call from many places;
 * the health probe runs only once per page load.
 */
export function bootstrapDemo() {
  initialization ||= initialize();
  return initialization;
}
