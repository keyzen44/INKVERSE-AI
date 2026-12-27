/**
 * Phase 5 — image provider adapters.
 *
 * The studio never hardcodes one engine. Adapters share a narrow contract
 * (`generate(request) → { buffer, mime, model, meta }`) and are selected by
 * configuration, with workflow templates and models editable per account:
 *
 *   - comfyui — self-hosted ComfyUI http API, fully configurable workflow
 *     template (`{{prompt}}`, `{{negative}}`, `{{width}}`, `{{height}}`,
 *     `{{seed}}`, `{{steps}}`, `{{cfg}}`, `{{sampler}}`, `{{checkpoint}}`,
 *     `{{denoise}}`, `{{image}}`), checkpoint/model, polling and reference
 *     upload through /upload/image.
 *   - openai — any OpenAI-compatible /images/generations endpoint; model and
 *     size configurable.
 *   - local — built-in deterministic renderer (see image-local.js) that works
 *     offline and produces real PNGs.
 *
 * Credentials and provider URLs stay server-side; providers must be https or
 * loopback http (same rule as the text providers).
 */
import { validateProviderUrl, timeoutMs } from './providers.js';
import { renderLocalImage } from './image-local.js';

export const IMAGE_PROVIDERS = [
  { id: 'comfyui', label: 'ComfyUI (self-hosted)', requiresBaseUrl: true, supportsWorkflow: true, supportsReferenceUpload: true },
  { id: 'openai', label: 'OpenAI-compatible images', requiresBaseUrl: false, supportsWorkflow: false, supportsReferenceUpload: false },
  { id: 'local', label: 'Built-in renderer (offline)', requiresBaseUrl: false, supportsWorkflow: false, supportsReferenceUpload: false },
];

export const WORKFLOW_PLACEHOLDERS = ['prompt', 'negative', 'width', 'height', 'seed', 'steps', 'cfg', 'sampler', 'checkpoint', 'denoise', 'image'];
const NUMERIC = new Set(['width', 'height', 'seed', 'steps', 'cfg', 'denoise']);
const MAX_WORKFLOW_CHARS = 120000;

export function defaultComfyWorkflow() {
  return JSON.stringify({
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '{{checkpoint}}' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: '{{prompt}}', clip: ['1', 1] } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: '{{negative}}', clip: ['1', 1] } },
    '4': { class_type: 'EmptyLatentImage', inputs: { width: '{{width}}', height: '{{height}}', batch_size: 1 } },
    '5': { class_type: 'KSampler', inputs: { seed: '{{seed}}', steps: '{{steps}}', cfg: '{{cfg}}', sampler_name: '{{sampler}}', scheduler: 'normal', denoise: '{{denoise}}', model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0] } },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'inkverse', images: ['6', 0] } },
  }, null, 2);
}

/** Substitute placeholders in a workflow template. Exported for tests. */
export function compileWorkflow(template, values = {}) {
  const source = String(template || defaultComfyWorkflow());
  if (source.length > MAX_WORKFLOW_CHARS) throw Object.assign(new Error('The workflow template is too large.'), { status: 400 });
  const replaced = source.replace(/"\{\{(\w+)\}\}"/g, (match, name) => {
    if (!WORKFLOW_PLACEHOLDERS.includes(name)) return match;
    const value = values[name];
    if (value === undefined || value === null) return match;
    if (NUMERIC.has(name)) {
      const number = Number(value);
      if (!Number.isFinite(number)) throw Object.assign(new Error(`Workflow placeholder ${name} needs a number.`), { status: 400 });
      return String(Math.round(number));
    }
    return JSON.stringify(String(value));
  });
  let workflow;
  try { workflow = JSON.parse(replaced); } catch { throw Object.assign(new Error('The workflow template is not valid JSON after substitution.'), { status: 400 }); }
  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) || !Object.keys(workflow).length) throw Object.assign(new Error('The workflow template must be a JSON object of nodes.'), { status: 400 });
  for (const [id, node] of Object.entries(workflow)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Object.assign(new Error('Workflow node ids may only contain letters, numbers, - and _.'), { status: 400 });
    if (!node || typeof node !== 'object' || typeof node.class_type !== 'string' || !node.class_type || typeof node.inputs !== 'object' || node.inputs === null) {
      throw Object.assign(new Error('Every workflow node needs a class_type and inputs.'), { status: 400 });
    }
  }
  return workflow;
}

export function workflowUsesReference(workflow) {
  return JSON.stringify(workflow).includes('LoadImage');
}

/** Resolve the effective provider from saved settings + environment. */
export function resolveImageProvider(settings = {}, env = process.env) {
  const choice = String(settings.provider || env.INKVERSE_IMAGE_PROVIDER || 'auto').toLowerCase();
  const comfyui = {
    id: 'comfyui',
    baseUrl: String(settings.comfyui?.baseUrl || env.COMFYUI_BASE_URL || 'http://127.0.0.1:8188').replace(/\/$/, ''),
    model: settings.comfyui?.checkpoint || env.COMFYUI_CHECKPOINT || 'v1-5-pruned-emaonly.safetensors',
    workflow: settings.comfyui?.workflow || defaultComfyWorkflow(),
    steps: Number(settings.comfyui?.steps ?? 24),
    cfg: Number(settings.comfyui?.cfg ?? 7),
    sampler: settings.comfyui?.sampler || 'euler',
    negative: settings.comfyui?.negative || 'text, letters, watermark, signature, logo, low quality, blurry, deformed',
    denoise: Number(settings.comfyui?.denoise ?? 0.75),
    configured: Boolean(settings.comfyui?.baseUrl || env.COMFYUI_BASE_URL || choice === 'comfyui'),
  };
  const openai = {
    id: 'openai',
    baseUrl: String(settings.openai?.baseUrl || env.OPENAI_IMAGE_BASE_URL || env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    model: settings.openai?.model || env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    apiKey: env.OPENAI_API_KEY || '',
    configured: Boolean(env.OPENAI_API_KEY),
  };
  const local = { id: 'local', model: 'inkverse-render-1', configured: true };
  // An explicitly chosen provider that has no connection details would
  // otherwise dead-end every job. Fall back to the built-in renderer and tell
  // the caller why (the UI keeps showing the requested provider as inactive).
  if (choice === 'comfyui') return settings.comfyui?.baseUrl || env.COMFYUI_BASE_URL ? comfyui : { ...local, fallbackFrom: 'comfyui' };
  if (choice === 'openai') return openai.configured ? openai : { ...local, fallbackFrom: 'openai' };
  if (choice === 'local') return local;
  if (comfyui.configured && (settings.comfyui?.baseUrl || env.COMFYUI_BASE_URL)) return comfyui;
  if (openai.configured) return openai;
  return local;
}

export function publicProviderStatus(settings = {}, env = process.env) {
  const active = resolveImageProvider(settings, env);
  return {
    active: active.id,
    model: active.model || null,
    providers: IMAGE_PROVIDERS.map(provider => ({
      ...provider,
      configured: provider.id === 'local' ? true
        : provider.id === 'comfyui' ? Boolean(settings.comfyui?.baseUrl || env.COMFYUI_BASE_URL)
          : Boolean(env.OPENAI_API_KEY),
    })),
    workflow: active.id === 'comfyui' ? active.workflow : null,
    defaults: {
      negative: active.negative || 'text, letters, watermark, signature, logo, low quality, blurry, deformed',
      steps: active.steps ?? 24, cfg: active.cfg ?? 7, sampler: active.sampler ?? 'euler',
    },
  };
}

/* --------------------------------------------------------------- helpers */

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function validateBytes(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32) throw Object.assign(new Error('The image provider returned no usable image.'), { status: 502, code: 'provider_empty_image' });
  if (bytes.length > MAX_IMAGE_BYTES) throw Object.assign(new Error('The generated image is larger than 8 MB.'), { status: 502, code: 'provider_image_too_large' });
  const png = bytes.subarray(0, 8).equals(PNG_SIGNATURE);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!png && !jpeg && !webp) throw Object.assign(new Error('The image provider returned an unsupported image format.'), { status: 502, code: 'provider_image_format' });
  return { mime: png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp', png };
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(Object.assign(new Error('Cancelled.'), { code: 'cancelled' }));
  const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); cleanup(); reject(Object.assign(new Error('Cancelled.'), { code: 'cancelled' })); };
  const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
  signal?.addEventListener?.('abort', onAbort, { once: true });
});

async function postJson(fetchImpl, url, body, headers = {}, timeout = 30000) {
  const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw Object.assign(new Error(`Image provider rejected the request (${response.status}).`), { status: 502, code: 'provider_rejected', retryable: response.status >= 500 || response.status === 429 });
  return response.json();
}

/* ------------------------------------------------------------------ ComfyUI */

async function uploadReference(fetchImpl, base, reference) {
  const form = new FormData();
  const name = `inkverse-ref-${Date.now()}.${reference.mime === 'image/jpeg' ? 'jpg' : 'png'}`;
  form.append('image', new Blob([reference.buffer], { type: reference.mime || 'image/png' }), name);
  form.append('overwrite', 'true');
  const response = await fetchImpl(`${base}/upload/image`, { method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Object.assign(new Error('The reference image could not be uploaded to ComfyUI.'), { status: 502, code: 'provider_reference_failed', retryable: true });
  const json = await response.json().catch(() => null);
  const stored = json?.name || json?.info?.filename;
  if (!stored) throw Object.assign(new Error('ComfyUI did not accept the reference image.'), { status: 502, code: 'provider_reference_failed' });
  return stored;
}

export async function generateComfy({
  config, request, env = process.env, fetchImpl = fetch, signal,
}) {
  const base = config.baseUrl.replace(/\/$/, '');
  validateProviderUrl(base);
  const timeout = timeoutMs(env, 60000);
  const values = {
    prompt: request.prompt,
    negative: request.negative || config.negative,
    width: request.width, height: request.height, seed: request.seed,
    steps: config.steps, cfg: config.cfg, sampler: config.sampler,
    checkpoint: config.model, denoise: request.denoise ?? config.denoise,
  };
  let referenceName = null;
  const workflowSource = config.workflow || defaultComfyWorkflow();
  const usesReference = /"LoadImage"|LoadImage/.test(workflowSource);
  if (usesReference && request.reference?.buffer) referenceName = await uploadReference(fetchImpl, base, request.reference);
  const workflow = compileWorkflow(workflowSource, { ...values, image: referenceName || '' });
  let submitted;
  try {
    submitted = await fetchImpl(`${base}/prompt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
      body: JSON.stringify({ prompt: workflow, client_id: `inkverse-${Date.now()}` }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
    throw Object.assign(new Error('The image provider is unavailable right now.'), { status: 502, code: 'provider_unavailable', retryable: true });
  }
  if (!submitted.ok) throw Object.assign(new Error(`ComfyUI rejected the workflow (${submitted.status}).`), { status: 502, code: 'provider_rejected', retryable: submitted.status >= 500 });
  const promptId = (await submitted.json().catch(() => null))?.prompt_id;
  if (!promptId) throw Object.assign(new Error('ComfyUI returned no prompt id.'), { status: 502, code: 'provider_no_prompt_id', retryable: true });

  const attempts = Math.max(1, Number(env.INKVERSE_IMAGE_POLL_ATTEMPTS) || 60);
  const interval = Math.max(10, Number(env.INKVERSE_IMAGE_POLL_INTERVAL_MS) || 1500);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (signal?.aborted) {
      fetchImpl(`${base}/interrupt`, { method: 'POST', body: JSON.stringify({ prompt_id: promptId }), headers: { 'Content-Type': 'application/json' } }).catch(() => {});
      throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
    }
    await sleep(interval, signal);
    let history;
    try {
      const response = await fetchImpl(`${base}/history/${encodeURIComponent(promptId)}`, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (!response.ok) continue;
      history = await response.json();
    } catch { continue; }
    const outputs = history?.[promptId]?.outputs || {};
    for (const node of Object.values(outputs)) {
      const image = node?.images?.[0];
      if (!image?.filename) continue;
      const view = new URL(`${base}/view`);
      view.searchParams.set('filename', image.filename);
      if (image.subfolder) view.searchParams.set('subfolder', image.subfolder);
      view.searchParams.set('type', image.type || 'output');
      const response = await fetchImpl(view, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (!response.ok) throw Object.assign(new Error('ComfyUI produced an image that could not be downloaded.'), { status: 502, code: 'provider_download_failed', retryable: true });
      const bytes = Buffer.from(await response.arrayBuffer());
      const { mime } = validateBytes(bytes);
      return { buffer: bytes, mime, model: config.model, meta: { promptId, referenceMode: referenceName ? 'upload' : request.reference ? 'prompt' : 'none', attempts: attempt + 1 } };
    }
  }
  throw Object.assign(new Error('The image provider timed out generating the image.'), { status: 504, code: 'provider_timeout', retryable: true });
}

/* ------------------------------------------------------------------- OpenAI */

export async function generateOpenAi({ config, request, env = process.env, fetchImpl = fetch, signal }) {
  const base = config.baseUrl.replace(/\/$/, '');
  validateProviderUrl(base);
  const size = `${request.width}x${request.height}`;
  const prompt = [request.prompt, request.negative ? `Avoid: ${request.negative}` : ''].filter(Boolean).join('\n');
  let response;
  try {
    response = await fetchImpl(`${base}/images/generations`, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey || env.OPENAI_API_KEY || ''}` },
      body: JSON.stringify({ model: config.model, prompt, size, n: 1, ...(String(config.model).startsWith('dall-e') ? { response_format: 'b64_json' } : {}) }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs(env, 60000))]) : AbortSignal.timeout(timeoutMs(env, 60000)),
    });
  } catch (error) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
    throw Object.assign(new Error('The image provider is unavailable right now.'), { status: 502, code: 'provider_unavailable', retryable: true });
  }
  if (!response.ok) throw Object.assign(new Error('The image provider rejected the request. Check the model and account access.'), { status: 502, code: 'provider_rejected', retryable: response.status >= 500 || response.status === 429 });
  const json = await response.json().catch(() => null);
  const encoded = json?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !encoded) throw Object.assign(new Error('The image provider returned no usable image.'), { status: 502, code: 'provider_empty_image' });
  const bytes = Buffer.from(encoded, 'base64');
  const { mime } = validateBytes(bytes);
  return { buffer: bytes, mime, model: config.model, meta: { referenceMode: request.reference ? 'prompt' : 'none' } };
}

/* -------------------------------------------------------------------- local */

export function generateLocal({ request }) {
  const rendered = renderLocalImage({
    kind: request.localKind || request.kind,
    view: request.view,
    width: request.width,
    height: request.height,
    seed: request.seed,
    palette: request.palette,
    mood: request.mood,
    genre: request.genre,
    accentText: request.accentText,
    referenceColours: request.referenceColours,
    figures: request.figures,
  });
  return { buffer: rendered.buffer, mime: 'image/png', model: 'inkverse-render-1', meta: { referenceMode: request.referenceColours?.length ? 'palette' : 'none' } };
}

/** Model listing for the settings UI. Never throws. */
export async function listImageModels(config, { env = process.env, fetchImpl = fetch } = {}) {
  if (config.id === 'local') return { models: [{ id: 'inkverse-render-1', label: 'Built-in renderer', note: 'Deterministic, offline, real PNG output.' }], source: 'builtin' };
  if (config.id === 'openai') {
    return { models: [{ id: config.model || 'gpt-image-1', label: config.model || 'gpt-image-1', note: 'Configured OpenAI-compatible model.' }], source: 'configuration' };
  }
  try {
    validateProviderUrl(config.baseUrl.replace(/\/$/, ''));
    const response = await fetchImpl(`${config.baseUrl.replace(/\/$/, '')}/object_info/CheckpointLoaderSimple`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('unavailable');
    const json = await response.json();
    const list = json?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
    const models = Array.isArray(list) ? list.slice(0, 100).map(name => ({ id: name, label: name })) : [];
    return { models: models.length ? models : [{ id: config.model, label: config.model }], source: models.length ? 'comfyui' : 'configuration' };
  } catch {
    return { models: [{ id: config.model, label: config.model }], source: 'configuration', warning: 'Could not reach ComfyUI to list checkpoints.' };
  }
}
