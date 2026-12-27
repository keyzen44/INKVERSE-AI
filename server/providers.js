import { randomUUID } from 'node:crypto';
import { fail } from './security.js';

/*
 * Modular AI provider adapter.
 *
 * Text providers:
 *   - "openai"  OpenAI-compatible /chat/completions (OPENAI_BASE_URL, OPENAI_API_KEY, OPENAI_MODEL)
 *   - "ollama"  Ollama-compatible local models /api/chat (OLLAMA_BASE_URL, OLLAMA_MODEL) — no API key
 *   - "local"   built-in deterministic story engine (handled by engine.js, no network)
 * Image providers:
 *   - "openai"  OpenAI-compatible /images/generations (OPENAI_IMAGE_* / OPENAI_BASE_URL)
 *   - "comfyui" ComfyUI local server http API (COMFYUI_BASE_URL, COMFYUI_CHECKPOINT)
 *
 * Selection: INKVERSE_TEXT_PROVIDER / INKVERSE_IMAGE_PROVIDER accept
 * auto|openai|ollama|local and auto|openai|comfyui. "auto" prefers an
 * explicitly configured remote provider, then local-only providers.
 * Credentials stay server-side; provider URLs must be https or loopback http.
 */

const cleanBase = value => String(value || '').replace(/\/$/, '');
const isLoopback = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);

export function validateProviderUrl(raw, { allowHttpLoopback = true } = {}) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('Invalid AI provider URL.'); }
  if (url.username || url.password) throw new Error('Invalid AI provider URL.');
  if (url.protocol === 'https:') return url;
  if (allowHttpLoopback && url.protocol === 'http:' && isLoopback(url.hostname)) return url;
  throw new Error('Invalid AI provider URL.');
}

export function timeoutMs(env = process.env, fallback = 25000) {
  const configured = Number(env.INKVERSE_AI_TIMEOUT_MS);
  return Number.isInteger(configured) && configured > 0 && configured <= 60000 ? configured : fallback;
}

const usage = new Map();
let usageSink = null;
export function setUsageSink(fn) { usageSink = typeof fn === 'function' ? fn : null; }
export function costRates(env = process.env) {
  const parse = (name) => { const value = Number(env[name]); return Number.isFinite(value) && value >= 0 ? value : 0; };
  return { inputPer1k: parse('INKVERSE_AI_INPUT_COST_PER_1K'), outputPer1k: parse('INKVERSE_AI_OUTPUT_COST_PER_1K') };
}
export function estimateCostUsd(inputTokens = 0, outputTokens = 0, env = process.env) {
  const rates = costRates(env);
  return Math.round(((inputTokens / 1000) * rates.inputPer1k + (outputTokens / 1000) * rates.outputPer1k) * 1e6) / 1e6;
}
export function resetProviderStats() { usage.clear(); }
export function providerUsage() {
  const out = {};
  for (const [key, value] of usage) out[key] = { ...value };
  return out;
}
function record(provider, ok, startedAt, detail = '', tokens = null, model = '') {
  const entry = usage.get(provider) || { requests: 0, successes: 0, failures: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0, lastLatencyMs: null, lastError: '', lastUsed: null, lastModel: '' };
  entry.requests += 1;
  if (ok) entry.successes += 1; else { entry.failures += 1; entry.lastError = detail || 'provider error'; }
  if (tokens) {
    entry.inputTokens += tokens.inputTokens || 0;
    entry.outputTokens += tokens.outputTokens || 0;
    entry.estimatedCostUsd = Math.round((entry.estimatedCostUsd + (tokens.estimatedCostUsd || 0)) * 1e6) / 1e6;
    if (model) entry.lastModel = model;
  }
  entry.lastLatencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  entry.lastUsed = new Date().toISOString();
  usage.set(provider, entry);
  if (ok && tokens && usageSink) {
    try { usageSink({ provider, model: model || entry.lastModel, inputTokens: tokens.inputTokens || 0, outputTokens: tokens.outputTokens || 0, estimatedCostUsd: tokens.estimatedCostUsd || 0 }); } catch { /* sink must never break generation */ }
  }
}

function parseTokenUsage(json, providerId, env) {
  let inputTokens = 0, outputTokens = 0;
  if (providerId === 'ollama') { inputTokens = Number(json?.prompt_eval_count || 0); outputTokens = Number(json?.eval_count || 0); }
  else { inputTokens = Number(json?.usage?.prompt_tokens || 0); outputTokens = Number(json?.usage?.completion_tokens || 0); }
  return { inputTokens, outputTokens, estimatedCostUsd: estimateCostUsd(inputTokens, outputTokens, env) };
}

export async function withRetry(fn, { env = process.env, sleepImpl = ms => new Promise(r => setTimeout(r, ms)), delayMs = 300 } = {}) {
  const configured = Number(env.INKVERSE_AI_RETRIES);
  const retries = Number.isInteger(configured) ? Math.max(0, Math.min(3, configured)) : 1;
  let attempt = 0;
  while (true) {
    try { return await fn(); } catch (error) {
      if (attempt >= retries || /Invalid AI provider URL/i.test(error?.message || '')) throw error;
      attempt += 1;
      await sleepImpl(delayMs * attempt);
    }
  }
}

export function textProviderConfig(env = process.env) {
  const choice = String(env.INKVERSE_TEXT_PROVIDER || 'auto').toLowerCase();
  const openai = {
    id: 'openai',
    configured: Boolean(env.OPENAI_API_KEY),
    baseUrl: cleanBase(env.OPENAI_BASE_URL || 'https://api.openai.com/v1'),
    model: env.OPENAI_MODEL || 'gpt-4o-mini',
    apiKey: env.OPENAI_API_KEY || '',
  };
  const ollama = {
    id: 'ollama',
    configured: Boolean(env.OLLAMA_BASE_URL || env.OLLAMA_MODEL || choice === 'ollama'),
    baseUrl: cleanBase(env.OLLAMA_BASE_URL || 'http://localhost:11434'),
    model: env.OLLAMA_MODEL || 'llama3.1',
    apiKey: env.OLLAMA_API_KEY || '',
  };
  if (choice === 'openai') return { ...openai, explicit: true };
  if (choice === 'ollama') return { ...ollama, explicit: true };
  if (choice === 'local') return { id: 'local', configured: false, baseUrl: '', model: '', apiKey: '', explicit: true };
  if (openai.configured) return { ...openai, explicit: false };
  return { id: 'local', configured: false, baseUrl: '', model: '', apiKey: '', explicit: false };
}

export function imageProviderConfig(env = process.env) {
  const choice = String(env.INKVERSE_IMAGE_PROVIDER || 'auto').toLowerCase();
  const openai = {
    id: 'openai',
    configured: Boolean(env.OPENAI_API_KEY),
    baseUrl: cleanBase(env.OPENAI_IMAGE_BASE_URL || env.OPENAI_BASE_URL || 'https://api.openai.com/v1'),
    model: env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
  };
  const comfyui = {
    id: 'comfyui',
    configured: Boolean(env.COMFYUI_BASE_URL || choice === 'comfyui'),
    baseUrl: cleanBase(env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188'),
    model: env.COMFYUI_CHECKPOINT || 'v1-5-pruned-emaonly.safetensors',
  };
  if (choice === 'openai') return { ...openai, explicit: true };
  if (choice === 'comfyui') return { ...comfyui, explicit: true };
  if (comfyui.configured && env.COMFYUI_BASE_URL) return { ...comfyui, explicit: false };
  if (openai.configured) return { ...openai, explicit: false };
  if (comfyui.configured) return { ...comfyui, explicit: false };
  return { id: 'unconfigured', configured: false, baseUrl: '', model: '', explicit: false };
}

export function textProviderConfigured(env = process.env) { return textProviderConfig(env).configured; }
export function imageProviderConfigured(env = process.env) { return imageProviderConfig(env).configured; }

export function providerStatus(env = process.env) {
  const text = textProviderConfig(env);
  const image = imageProviderConfig(env);
  return {
    text: { provider: text.id, model: text.model || null, configured: text.configured },
    image: { provider: image.id, model: image.model || null, configured: image.configured },
    usage: providerUsage(),
  };
}

async function readLimitedText(response, limit = 1024 * 1024) {
  if (Number(response.headers?.get?.('content-length')) > limit) throw new Error('AI provider response is too large.');
  const reader = response.body?.getReader?.();
  if (!reader || typeof reader.read !== 'function') {
    const text = await response.text();
    if (text.length > limit) throw new Error('AI provider response is too large.');
    return text;
  }
  const chunks = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel?.(); throw new Error('AI provider response is too large.'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function postJson(fetchImpl, url, body, headers, timeout) {
  const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error('AI provider unavailable.');
  return JSON.parse(await readLimitedText(response));
}

function containsSecret(text, secrets) {
  return (secrets || []).some(secret => secret && text.includes(secret));
}

/**
 * Chat completion through the configured provider.
 * Returns { candidate, provider } — candidate is '' when the provider is
 * not configured, returns nothing usable, or echoes a configured secret.
 */
export async function providerChat(messages, { model, temperature = 0.8, secrets = [], env = process.env, fetchImpl = fetch, sleepImpl, retryDelayMs } = {}) {
  const config = textProviderConfig(env);
  if (!config.configured) return { candidate: '', provider: 'local' };
  const started = performance.now();
  try {
    validateProviderUrl(config.baseUrl);
    let candidate = '';
    let json;
    await withRetry(async () => {
      if (config.id === 'ollama') {
        const target = new URL(`${config.baseUrl.replace(/\/$/, '')}/api/chat`);
        json = await postJson(fetchImpl, target, { model: model || config.model, stream: false, messages, options: { temperature } }, config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}, timeoutMs(env));
        candidate = json?.message?.content ?? '';
      } else {
        const target = new URL(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`);
        json = await postJson(fetchImpl, target, { model: model || config.model, temperature, messages }, { Authorization: `Bearer ${config.apiKey}` }, timeoutMs(env));
        candidate = json?.choices?.[0]?.message?.content ?? '';
      }
    }, { env, sleepImpl, delayMs: retryDelayMs });
    if (typeof candidate !== 'string' || candidate.length > 50000 || containsSecret(candidate, secrets)) {
      record(config.id, false, started, 'unusable response');
      return { candidate: '', provider: config.id, usage: null };
    }
    const tokens = parseTokenUsage(json, config.id, env);
    record(config.id, true, started, '', tokens, model || config.model);
    return { candidate, provider: config.id, usage: tokens };
  } catch (error) {
    record(config.id, false, started, error?.message || 'provider error');
    throw error;
  }
}

/** Minimal standard txt2img workflow for the ComfyUI http API. Exported for tests. */
export function buildComfyWorkflow({ prompt, width = 1024, height = 1536, seed = 42, checkpoint = 'v1-5-pruned-emaonly.safetensors', steps = 24, cfg = 7 } = {}) {
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, low quality, text, watermark', clip: ['1', 1] } },
    '4': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
    '5': { class_type: 'KSampler', inputs: { seed, steps, cfg, sampler_name: 'euler', scheduler: 'normal', denoise: 1, model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0] } },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'inkverse', images: ['6', 0] } },
  };
}

const parseSize = size => {
  const match = /^(\d{3,4})x(\d{3,4})$/.exec(String(size || '1024x1536'));
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 1024, height: 1536 };
};

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

async function generateComfyImage(config, { prompt, size }, { env, fetchImpl, sleepImpl, pollAttempts }) {
  const base = config.baseUrl.replace(/\/$/, '');
  validateProviderUrl(base);
  const { width, height } = parseSize(size);
  const workflow = buildComfyWorkflow({ prompt, width, height, checkpoint: config.model, seed: Math.floor(Math.random() * 1e9) });
  const timeout = timeoutMs(env, 45000);
  let submitted;
  try {
    submitted = await postJson(fetchImpl, `${base}/prompt`, { prompt: workflow, client_id: randomUUID() }, {}, timeout);
  } catch { throw fail(503, 'Image provider is unavailable right now. Try again later.'); }
  const promptId = submitted?.prompt_id;
  if (!promptId) throw fail(503, 'Image provider returned no prompt id.');
  const attempts = Number.isInteger(pollAttempts) && pollAttempts > 0 ? pollAttempts : 40;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await sleepImpl(1500);
    let history;
    try {
      const response = await fetchImpl(`${base}/history/${promptId}`, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (!response.ok) continue;
      history = JSON.parse(await readLimitedText(response));
    } catch { continue; }
    const outputs = history?.[promptId]?.outputs || {};
    for (const node of Object.values(outputs)) {
      const image = node?.images?.[0];
      if (!image?.filename) continue;
      const view = new URL(`${base}/view`);
      view.searchParams.set('filename', image.filename);
      if (image.subfolder) view.searchParams.set('subfolder', image.subfolder);
      view.searchParams.set('type', image.type || 'output');
      let bytes;
      try {
        const response = await fetchImpl(view, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
        if (!response.ok) throw new Error('view failed');
        bytes = Buffer.from(await response.arrayBuffer());
      } catch { throw fail(503, 'Image provider returned no usable image.'); }
      const isPng = bytes.subarray(0, 8).equals(pngSignature);
      const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
      if (bytes.length > 3 * 1024 * 1024 || (!isPng && !isJpeg)) throw fail(503, 'Image provider returned an unsupported image format.');
      return { url: `data:image/${isPng ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`, model: config.model, size, provider: 'comfyui' };
    }
  }
  throw fail(503, 'Image provider timed out generating the image. Try again later.');
}

async function generateOpenAiImage(config, { prompt, kind, style, genre, size }, { env }) {
  const base = config.baseUrl.replace(/\/$/, '');
  validateProviderUrl(base);
  const url = new URL(`${base}/images/generations`);
  const direction = kind === 'cover'
    ? `Book cover artwork. Genre: ${genre || 'Fantasy'}. Style: ${style || 'Cinematic fantasy'}. Do not include text, titles, or lettering.`
    : kind === 'manga'
      ? `Manga panel artwork. Style: ${style || 'Black-and-white manga'}. Do not include speech bubbles or lettering.`
      : 'Character portrait. Do not include text.';
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey || env.OPENAI_API_KEY || ''}` }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs(env, 45000)),
      body: JSON.stringify({ model: config.model, prompt: `${direction}\n${prompt}`, size, n: 1, ...(config.model.startsWith('dall-e') ? { response_format: 'b64_json' } : {}) }),
    });
  } catch { throw fail(503, 'Image provider is unavailable right now. Try again later.'); }
  if (!response.ok) throw fail(503, 'Image provider rejected the request. Check the configured model and account access.');
  const json = await response.json().catch(() => null);
  const encoded = json?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw fail(503, 'Image provider returned no usable image.');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > 3 * 1024 * 1024 || !bytes.subarray(0, 8).equals(pngSignature)) throw fail(503, 'Image provider returned an unsupported image format.');
  return { url: `data:image/png;base64,${encoded}`, model: config.model, size, provider: 'openai' };
}

/**
 * Image generation through the configured provider.
 * Options: { prompt, kind, style, genre, size, env, fetchImpl, sleepImpl, pollAttempts } (test seams).
 */
export async function providerGenerateImage(options = {}) {
  const env = options.env || process.env;
  const config = imageProviderConfig(env);
  const started = performance.now();
  const fullPrompt = options.prompt || '';
  try {
    let result;
    if (config.id === 'comfyui') {
      const direction = options.kind === 'cover'
        ? `Book cover artwork. Genre: ${options.genre || 'Fantasy'}. Style: ${options.style || 'Cinematic fantasy'}. No text or lettering.`
        : options.kind === 'manga'
          ? `Manga panel artwork. Style: ${options.style || 'Black-and-white manga'}. No speech bubbles or lettering.`
          : 'Character portrait. No text.';
      result = await generateComfyImage(config, { prompt: `${direction}\n${fullPrompt}`, size: options.size || '1024x1536' }, {
        env,
        fetchImpl: options.fetchImpl || fetch,
        sleepImpl: options.sleepImpl || (ms => new Promise(resolve => setTimeout(resolve, ms))),
        pollAttempts: options.pollAttempts,
      });
    } else if (config.id === 'openai') {
      result = await generateOpenAiImage(config, { prompt: fullPrompt, kind: options.kind, style: options.style, genre: options.genre, size: options.size || '1024x1536' }, { env });
    } else {
      throw fail(503, 'Image generation is not configured. Set OPENAI_API_KEY (and optionally OPENAI_IMAGE_MODEL) or COMFYUI_BASE_URL on the server.');
    }
    record(`image:${config.id}`, true, started);
    return result;
  } catch (error) {
    record(`image:${config.id}`, false, started, error?.message || 'provider error');
    throw error;
  }
}

/* ---------------- Streaming ---------------- */

async function readStreamLines(response, onLine, limit = 1024 * 1024) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (text.length > limit) throw new Error('AI provider response is too large.');
    for (const line of text.split(/\r?\n/)) onLine(line);
    return;
  }
  const decoder = new TextDecoder();
  let buffer = ''; let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel?.(); throw new Error('AI provider response is too large.'); }
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) { onLine(buffer.slice(0, index).replace(/\r$/, '')); buffer = buffer.slice(index + 1); }
  }
  buffer += decoder.decode();
  if (buffer) onLine(buffer.replace(/\r$/, ''));
}

/**
 * Streaming chat completion. onToken(delta) fires per chunk; the returned
 * candidate is the full accumulated text ('' when a configured secret is
 * echoed — callers must not persist streamed text when candidate is '').
 */
export async function providerChatStream(messages, { model, temperature = 0.8, secrets = [], env = process.env, fetchImpl = fetch, onToken = () => {}, signal = null } = {}) {
  const config = textProviderConfig(env);
  if (!config.configured) return { candidate: '', provider: 'local', usage: null };
  const started = performance.now();
  let accumulated = '';
  let streamUsage = null;
  try {
    validateProviderUrl(config.baseUrl);
    const isOllama = config.id === 'ollama';
    const target = new URL(isOllama ? `${config.baseUrl.replace(/\/$/, '')}/api/chat` : `${config.baseUrl.replace(/\/$/, '')}/chat/completions`);
    const body = isOllama
      ? { model: model || config.model, stream: true, messages, options: { temperature } }
      : { model: model || config.model, temperature, stream: true, messages };
    const response = await fetchImpl(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify(body), redirect: 'error',
      // Cancellation: the caller's AbortSignal (client disconnect) aborts the
      // provider request as soon as it fires; the timeout still applies.
      signal: signal ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs(env))]) : signal) : AbortSignal.timeout(timeoutMs(env)),
    });
    if (!response.ok) throw new Error('AI provider unavailable.');
    await readStreamLines(response, line => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let delta = '';
      try {
        if (isOllama) {
          const json = JSON.parse(trimmed);
          delta = json?.message?.content || '';
          if (json?.prompt_eval_count || json?.eval_count) streamUsage = parseTokenUsage(json, 'ollama', env);
        } else if (trimmed === 'data: [DONE]') return;
        else if (trimmed.startsWith('data:')) delta = JSON.parse(trimmed.slice(5).trim())?.choices?.[0]?.delta?.content || '';
      } catch { return; }
      if (delta) { accumulated += delta; onToken(delta); }
    });
    if (accumulated.length > 50000 || containsSecret(accumulated, secrets)) {
      record(config.id, false, started, 'unusable response');
      return { candidate: '', provider: config.id, usage: null };
    }
    record(config.id, true, started, '', streamUsage, model || config.model);
    return { candidate: accumulated, provider: config.id, usage: streamUsage };
  } catch (error) {
    record(config.id, false, started, error?.message || 'provider error');
    throw error;
  }
}

/* ---------------- Model discovery ---------------- */

/**
 * List the models the configured text provider currently serves (Ollama
 * /api/tags, OpenAI-compatible /models). Used by the AI settings panel so model
 * selection is a real choice rather than a free-text field only.
 */
export async function providerModels({ env = process.env, fetchImpl = fetch, timeout = 5000 } = {}) {
  const config = textProviderConfig(env);
  if (!config.configured) return { provider: 'local', models: [] };
  validateProviderUrl(config.baseUrl);
  const isOllama = config.id === 'ollama';
  const target = new URL(isOllama ? `${config.baseUrl.replace(/\/$/, '')}/api/tags` : `${config.baseUrl.replace(/\/$/, '')}/models`);
  const response = await fetchImpl(target, {
    headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`The provider would not list models (${response.status}).`);
  const payload = await response.json().catch(() => ({}));
  const models = isOllama
    ? (payload.models || []).map(model => model?.name).filter(Boolean)
    : (payload.data || []).map(model => model?.id).filter(Boolean);
  return { provider: config.id, models: [...new Set(models)].slice(0, 60) };
}

/* ---------------- Connection testing ---------------- */

async function probe(url, headers, fetchImpl, timeout = 5000) {
  const started = performance.now();
  const response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`Provider responded ${response.status}.`);
  return { latencyMs: Math.round(performance.now() - started) };
}

/** Lightweight connectivity + model-availability checks for configured providers. */
export async function providerConnectionTest({ env = process.env, fetchImpl = fetch } = {}) {
  const text = textProviderConfig(env);
  const image = imageProviderConfig(env);
  const result = { text: { provider: text.id, ok: false, latencyMs: null, models: [], configuredModel: text.model || null }, image: { provider: image.id, ok: false, latencyMs: null, models: [], configuredModel: image.model || null } };
  if (text.id === 'local') { result.text.ok = true; result.text.latencyMs = 0; }
  else {
    try {
      validateProviderUrl(text.baseUrl);
      const base = text.baseUrl.replace(/\/$/, '');
      if (text.id === 'ollama') {
        const probeResult = await probe(`${base}/api/tags`, {}, fetchImpl);
        result.text.latencyMs = probeResult.latencyMs;
        result.text.ok = true;
        // models are fetched by caller-visible second probe below via fetchImpl reuse
        try {
          const response = await fetchImpl(`${base}/api/tags`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
          const json = await response.json().catch(() => null);
          result.text.models = (json?.models || []).map(m => m.name).filter(Boolean).slice(0, 20);
        } catch { /* connectivity already proven */ }
      } else {
        const probeResult = await probe(`${base}/models`, { Authorization: `Bearer ${text.apiKey}` }, fetchImpl);
        result.text.latencyMs = probeResult.latencyMs;
        result.text.ok = true;
        try {
          const response = await fetchImpl(`${base}/models`, { headers: { Authorization: `Bearer ${text.apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(5000) });
          const json = await response.json().catch(() => null);
          result.text.models = (json?.data || []).map(m => m.id).filter(Boolean).slice(0, 20);
        } catch { /* connectivity already proven */ }
      }
    } catch (error) { result.text.error = String(error?.message || 'unavailable').slice(0, 200); }
  }
  if (image.id === 'unconfigured') result.image.error = 'Image generation is not configured.';
  else {
    try {
      validateProviderUrl(image.baseUrl);
      const base = image.baseUrl.replace(/\/$/, '');
      if (image.id === 'comfyui') {
        const probeResult = await probe(`${base}/system_stats`, {}, fetchImpl);
        result.image.latencyMs = probeResult.latencyMs;
        result.image.ok = true;
      } else {
        const probeResult = await probe(`${base}/models`, { Authorization: `Bearer ${env.OPENAI_API_KEY || ''}` }, fetchImpl);
        result.image.latencyMs = probeResult.latencyMs;
        result.image.ok = true;
      }
    } catch (error) { result.image.error = String(error?.message || 'unavailable').slice(0, 200); }
  }
  result.text.modelAvailable = result.text.models.length ? result.text.models.includes(result.text.configuredModel) : null;
  return result;
}
