/*
 * Structured logging.
 *
 * Default: human-readable lines (`INFO message {meta}`) — unchanged dev
 * experience. With INKVERSE_LOG_FORMAT=json, each event is one JSON line
 * ({ts, level, message, ...meta}) suitable for log aggregators.
 *
 * Only safe metadata should be passed by callers: never request bodies,
 * tokens, passwords, or provider keys. Request logging (enabled in json
 * mode, or INKVERSE_LOG_REQUESTS=true) records method, path (no query
 * string), status and duration only.
 */

const jsonMode = () => process.env.INKVERSE_LOG_FORMAT === 'json';

function emit(level, message, meta = {}) {
  const ts = new Date().toISOString();
  if (jsonMode()) {
    const record = { ts, level, message, ...meta };
    const line = JSON.stringify(record);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
    return;
  }
  const suffix = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  const line = `${level.toUpperCase()} ${message}${suffix}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const log = {
  info: (message, meta) => emit('info', message, meta),
  warn: (message, meta) => emit('warn', message, meta),
  error: (message, meta) => emit('error', message, meta),
};

export const requestLoggingEnabled = () =>
  jsonMode() || process.env.INKVERSE_LOG_REQUESTS === 'true';

/** Express middleware: log one line per finished response (method, path, status, ms). */
export function requestLogger() {
  return (req, res, next) => {
    if (!requestLoggingEnabled()) return next();
    const started = Date.now();
    res.on('finish', () => {
      log.info('http.request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - started,
      });
    });
    next();
  };
}
