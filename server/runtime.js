/*
 * Runtime helpers shared by the long-running Node server and the Vercel
 * Function entry point.
 *
 * Persistence rule for serverless: a route's `store.save()` schedules a
 * debounced PostgreSQL upsert. A response must not complete before that
 * upsert, because Vercel may freeze the invocation as soon as the response is
 * sent. `persistenceMiddleware` flushes first and turns a failed flush into a
 * retryable 503 instead of a silent lost write.
 */

export const isServerless = (env = process.env) => Boolean(env.VERCEL || env.INKVERSE_SERVERLESS === 'true');

export function persistenceMiddleware(store) {
  return (_req, res, next) => {
    if (!store.postgres) return next();
    const originalEnd = res.end;
    let ending = false;
    res.end = function endAfterFlush(chunk, encoding, callback) {
      if (ending) return originalEnd.call(this, chunk, encoding, callback);
      ending = true;
      const finish = () => {
        if (!this.writableEnded) originalEnd.call(this, chunk, encoding, callback);
      };
      const failed = error => {
        if (this.headersSent || this.writableEnded) { originalEnd.call(this); return; }
        this.statusCode = 503;
        this.removeHeader('Content-Length');
        this.removeHeader('Content-Encoding');
        this.setHeader('Content-Type', 'application/json; charset=utf-8');
        this.setHeader('Cache-Control', 'no-store');
        originalEnd.call(this, JSON.stringify({
          error: 'Your change could not be saved because the database is unavailable. Please retry; nothing was confirmed as saved.',
          code: 'persistence_unavailable',
        }));
        // The original error is logged by the caller's error handler; never
        // send database details to the browser.
        if (error) store.lastPersistenceError = String(error.message || error);
      };
      const timer = setTimeout(() => failed(new Error('Database flush timed out.')), 15000);
      timer.unref?.();
      Promise.resolve(store.flushPostgres()).then(() => { clearTimeout(timer); finish(); }, error => { clearTimeout(timer); failed(error); });
      return this;
    };
    next();
  };
}

export function cronJobsHandler(store, runDueJobs) {
  return async (req, res) => {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret) return res.status(503).json({ error: 'Scheduled jobs are not configured (CRON_SECRET is missing).' });
    if (req.get('authorization') !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized.' });
    const summary = runDueJobs(store);
    await store.flushPostgres();
    res.json({ ok: true, ...summary, at: new Date().toISOString() });
  };
}
