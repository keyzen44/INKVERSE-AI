import crypto from 'node:crypto';
import { log } from './log.js';

/*
 * Background jobs: session/token pruning and scheduled-publishing sweeps.
 * Chapter visibility itself is evaluated lazily at read time (publishAt),
 * so the job's responsibility is housekeeping and follower notifications
 * when a scheduled chapter goes live. Runs in-process on an interval;
 * disable with INKVERSE_JOBS=off. All logic lives in runDueJobs so it is
 * unit-testable with a fake store.
 */

const uid = () => crypto.randomUUID();

export function runDueJobs(store, now = new Date()) {
  const at = now.getTime();
  const summary = { prunedSessions: 0, prunedTokens: 0, publishedDue: [], notificationsCreated: 0 };
  const data = store.data;
  const beforeSessions = (data.sessions || []).length;
  data.sessions = (data.sessions || []).filter(s => s.expires > at);
  summary.prunedSessions = beforeSessions - data.sessions.length;
  for (const key of ['passwordResets', 'emailVerifications']) {
    const before = (data[key] || []).length;
    data[key] = (data[key] || []).filter(entry => entry.expires > at);
    summary.prunedTokens += before - data[key].length;
  }

  data.jobState ||= {};
  data.jobState.publishedNotified ||= {};
  for (const novel of data.novels || []) {
    if (novel.publication?.visibility !== 'public') continue;
    const main = (novel.branches || []).find(b => b.id === novel.mainBranchId);
    if (!main) continue;
    for (const chapter of main.data?.chapters || []) {
      const settings = novel.publication.chapters?.[chapter.id];
      if (!settings?.published || !settings.publishAt) continue;
      if (Date.parse(settings.publishAt) > at) continue;
      const key = `${novel.id}:${chapter.id}`;
      if (data.jobState.publishedNotified[key]) continue;
      data.jobState.publishedNotified[key] = new Date().toISOString();
      summary.publishedDue.push(key);
      if (!novel.ownerId) continue;
      const followers = (data.community || []).filter(c => c.type === 'follow' && c.authorId === novel.ownerId);
      for (const follower of followers) {
        data.notifications ||= [];
        data.notifications.push({ id: uid(), userId: follower.userId, key: `scheduled:${key}`, message: `“${chapter.title}” is now available in ${novel.title}.`, created: new Date().toISOString(), read: false });
        summary.notificationsCreated += 1;
      }
    }
  }
  data.jobState.lastRun = new Date().toISOString();
  if (summary.prunedSessions || summary.prunedTokens || summary.publishedDue.length || summary.notificationsCreated) store.save();
  return summary;
}

export function jobsStatus(store, intervalMs) {
  return {
    enabled: process.env.INKVERSE_JOBS !== 'off',
    intervalMs: intervalMs || null,
    lastRun: store.data.jobState?.lastRun || null,
    publishedNotified: Object.keys(store.data.jobState?.publishedNotified || {}).length,
  };
}

export function startJobs(store, { intervalMs } = {}) {
  if (process.env.INKVERSE_JOBS === 'off') return null;
  const configured = Number(intervalMs ?? process.env.INKVERSE_JOBS_INTERVAL_MS);
  const every = Number.isInteger(configured) && configured >= 1000 ? configured : 30000;
  const tick = () => {
    try { runDueJobs(store); } catch (error) { log.warn(`Background job failed: ${error.message}`); }
  };
  const first = setTimeout(tick, 1000);
  first.unref?.();
  const timer = setInterval(tick, every);
  timer.unref?.();
  return { every, stop: () => { clearTimeout(first); clearInterval(timer); } };
}
