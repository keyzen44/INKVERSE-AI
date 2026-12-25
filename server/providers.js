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
export function resetProviderStats() { usage.clear(); }
export function providerUsage() {
  const out = {};
  for (const [key, value] of usage) out[key] = { ...value };
  return out;
}
function record(provider, ok, startedAt, detail = '') {
  const entry = usage.get(provider) || { requests: 0, successes: 0, failures: 0, lastLatencyMs: null, lastError: '', lastUsed: null };
  entry.requests += 1;
  if (ok) entry.successes += 1; else { entry.failures += 1; entry.lastError = detail || 'provider error'; }
  entry.lastLatencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  entry.lastUsed = new Date().toISOString();
  usage.set(provider, entry);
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
export async function providerChat(messages, { model, temperature = 0.8, secrets = [], env = process.env, fetchImpl = fetch } = {}) {
  const config = textProviderConfig(env);
  if (!config.configured) return { candidate: '', provider: 'local' };
  const started = performance.now();
  try {
    const url = validateProviderUrl(config.baseUrl);
    let candidate = '';
    if (config.id === 'ollama') {
      const target = new URL(`${config.baseUrl.replace(/\/$/, '')}/api/chat`);
      const json = await postJson(fetchImpl, target, { model: model || config.model, stream: false, messages, options: { temperature } }, config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}, timeoutMs(env));
      candidate = json?.message?.content ?? '';
    } else {
      const target = new URL(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`);
      const json = await postJson(fetchImpl, target, { model: model || config.model, temperature, messages }, { Authorization: `Bearer ${config.apiKey}` }, timeoutMs(env));
      candidate = json?.choices?.[0]?.message?.content ?? '';
    }
    void url;
    if (typeof candidate !== 'string' || candidate.length > 50000 || containsSecret(candidate, secrets)) {
      record(config.id, false, started, 'unusable response');
      return { candidate: '', provider: config.id };
    }
    record(config.id, true, started);
    return { candidate, provider: config.id };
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
