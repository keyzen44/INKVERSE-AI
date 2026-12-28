import { api, apiUrl, getApiToken } from '../../api';

/**
 * Phase 2 — Advanced AI Writer Studio client.
 *
 * Every AI call streams through Server-Sent Events: tokens arrive as they are
 * generated, the caller can abort mid-flight (a real provider cancellation),
 * and failures surface as typed errors with a machine-readable `code` so the UI
 * can explain what to fix instead of showing a generic failure.
 */

export interface StudioGeneration {
  id: string; tool: string; provider: string; model: string; chapterId: string | null;
  inputChars: number; output: string; status: string; created: string;
  tokens: { inputTokens?: number; outputTokens?: number } | null; latencyMs: number | null; error: string | null;
}

export interface StructureScene { id: string; title: string; beat: string }
export interface StructureChapter { id: string; title: string; synopsis: string; scenes: StructureScene[] }
export interface StructureAct { id: string; name: string; summary: string; chapters: StructureChapter[] }
export interface StoryStructure {
  premise: string; synopsis: string; themes: string[]; subplots: { title: string; summary: string }[];
  acts: StructureAct[]; climax: { title: string; summary: string }; resolution: { title: string; summary: string };
  source: 'ai' | 'template' | 'author'; createdAt?: string; updatedAt?: string;
}

export interface ChapterVersion { id: string; title: string; content: string; created: string; revision: number; words: number; latest: boolean }

export interface TrashItem { id: string; title: string; genre: string; trashedAt: string; chapters: number }

export interface AiTool { id: string; label: string; hint: string; mode: 'replace' | 'append' | 'list' }

export interface AiRuntime {
  configured: boolean;
  provider: { text: { provider: string; model: string | null; configured: boolean } };
  models: string[];
  modelError: string | null;
  config: { model: string; temperature: number };
  limits: { inputChars: number; history: number; trash: number };
  tools: AiTool[];
}

export interface ToolStreamHandlers {
  signal?: AbortSignal;
  onStart?: (info: { generationId: string; provider: string; model: string; temperature: number }) => void;
  onToken?: (delta: string, text: string) => void;
}

export interface ToolStreamResult {
  generationId: string; text: string; provider: string; model: string;
  usage: { inputTokens?: number; outputTokens?: number } | null; latencyMs: number | null;
}

const headers = (): HeadersInit => {
  const token = getApiToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
};

export class AiStreamError extends Error {
  code: string;
  constructor(message: string, code: string) { super(message); this.name = 'AiStreamError'; this.code = code; }
}

/** Read an SSE response, dispatching typed events. */
async function readEvents(response: Response, handlers: ToolStreamHandlers, onEvent: (event: string, data: any) => void) {
  if (!response.body) throw new AiStreamError('This browser cannot read the AI stream.', 'stream_unsupported');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary: number;
    while ((boundary = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const payloadLine = /^data: (.+)$/m.exec(block)?.[1];
      if (!event) continue;
      const data = payloadLine ? JSON.parse(payloadLine) : {};
      if (event === 'token') { text += String(data.delta || ''); handlers.onToken?.(String(data.delta || ''), text); }
      onEvent(event, data);
    }
  }
  return text;
}

async function stream(path: string, body: unknown, handlers: ToolStreamHandlers = {}): Promise<ToolStreamResult> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: handlers.signal });
  } catch (error: any) {
    if (error?.name === 'AbortError') throw new AiStreamError('Generation cancelled.', 'cancelled');
    throw new AiStreamError('Could not reach the AI provider. Check your connection.', 'network');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new AiStreamError(data.error || 'The AI request failed.', data.code || 'request_failed');
  }
  let result: ToolStreamResult | null = null;
  let failure: AiStreamError | null = null;
  try {
    await readEvents(response, handlers, (event, data) => {
      if (event === 'start') handlers.onStart?.({ generationId: data.generationId, provider: data.provider, model: data.model, temperature: data.temperature });
      if (event === 'done') result = { generationId: data.generationId, text: data.text, provider: data.provider, model: data.model, usage: data.usage || null, latencyMs: data.latencyMs ?? null };
      if (event === 'error') failure = new AiStreamError(data.message || 'The AI request failed.', data.code || 'provider_error');
    });
  } catch (error: any) {
    if (error?.name === 'AbortError' || handlers.signal?.aborted) throw new AiStreamError('Generation cancelled.', 'cancelled');
    throw error;
  }
  if (failure) throw failure;
  if (!result) throw new AiStreamError('The stream ended before the AI finished. Try again.', 'stream_incomplete');
  return result;
}

export const studioApi = {
  /** Story details, category and tags (recoverable deletion lives below). */
  updateMeta: (id: string, payload: { title?: string; genre?: string; description?: string; category?: string; tags?: string[]; series?: string; status?: string }) =>
    api<{ ok: boolean; story: { id: string; title: string; category: string; tags: string[]; genre: string; description: string; status: string }; categories: string[] }>(`/novels/${encodeURIComponent(id)}/meta`, { method: 'PATCH', body: JSON.stringify(payload) }),

  structure: (id: string) => api<{ structure: StoryStructure | null; categories: string[]; providerConfigured: boolean }>(`/novels/${encodeURIComponent(id)}/structure`),
  saveStructure: (id: string, structure: StoryStructure) => api<{ structure: StoryStructure }>(`/novels/${encodeURIComponent(id)}/structure`, { method: 'PUT', body: JSON.stringify({ structure }) }),
  generateStructure: (id: string, options: { mode?: 'auto' | 'ai' | 'template'; acts?: number; chaptersPerAct?: number } = {}) =>
    api<{ structure: StoryStructure; source: 'ai' | 'template'; provider?: string; notice?: string }>(`/novels/${encodeURIComponent(id)}/structure/generate`, { method: 'POST', body: JSON.stringify(options) }),
  chaptersFromStructure: (id: string, structure?: StoryStructure) =>
    api<{ created: { id: string; number: number; title: string; scenes: number }[]; total: number; skipped: number }>(`/novels/${encodeURIComponent(id)}/structure/chapters`, { method: 'POST', body: JSON.stringify(structure ? { structure } : {}) }),

  analyzeRough: (id: string, payload: { text?: string; chapterId?: string }) =>
    api<{ analysis: RoughAnalysis; providerConfigured: boolean }>(`/novels/${encodeURIComponent(id)}/rough-work/analyze`, { method: 'POST', body: JSON.stringify(payload) }),
  transformRough: (id: string, payload: { text?: string; chapterId?: string; instruction?: string }, handlers: ToolStreamHandlers = {}) =>
    stream(`/novels/${encodeURIComponent(id)}/rough-work/transform`, payload, handlers),

  runTool: (id: string, tool: string, payload: { chapterId?: string; selection?: string; text?: string; instruction?: string; tone?: string; characterId?: string; model?: string }, handlers: ToolStreamHandlers = {}) =>
    stream(`/novels/${encodeURIComponent(id)}/ai/tools/${encodeURIComponent(tool)}`, payload, handlers),

  history: (id: string) => api<{ history: StudioGeneration[]; tools: AiTool[] }>(`/novels/${encodeURIComponent(id)}/ai/history`),
  setGenerationStatus: (id: string, generationId: string, status: 'accepted' | 'rejected' | 'dismissed') =>
    api<{ generation: StudioGeneration }>(`/novels/${encodeURIComponent(id)}/ai/history/${encodeURIComponent(generationId)}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  clearHistory: (id: string) => api<{ ok: boolean }>(`/novels/${encodeURIComponent(id)}/ai/history`, { method: 'DELETE' }),

  versions: (id: string, chapterId: string) =>
    api<{ chapterId: string; revision: number; versions: ChapterVersion[]; autosave: { intervalMs: number; maxVersions: number } }>(`/novels/${encodeURIComponent(id)}/chapters/${encodeURIComponent(chapterId)}/versions`),
  restoreVersion: (id: string, chapterId: string, versionId: string) =>
    api<{ chapter: { id: string; content: string; title: string; revision: number } }>(`/novels/${encodeURIComponent(id)}/chapters/${encodeURIComponent(chapterId)}/restore`, { method: 'POST', body: JSON.stringify({ versionId }) }),

  trash: () => api<{ trash: TrashItem[]; limit: number }>('/trash'),
  restoreFromTrash: (trashId: string) => api<{ ok: boolean; story: { id: string; title: string } }>(`/trash/${encodeURIComponent(trashId)}/restore`, { method: 'POST' }),
  purge: (trashId: string) => api<{ ok: boolean }>(`/trash/${encodeURIComponent(trashId)}`, { method: 'DELETE', body: JSON.stringify({ confirm: true }) }),

  runtime: () => api<AiRuntime>('/ai/runtime'),
  saveRuntime: (config: { model?: string | null; temperature?: number }) => api<{ config: { model: string; temperature: number } }>('/ai/runtime', { method: 'PUT', body: JSON.stringify(config) }),
  testRuntime: () => api<{ text: { ok: boolean; latencyMs: number | null; models: string[]; provider: string } }>('/ai/runtime/test', { method: 'POST' }),
};

export interface RoughAnalysis {
  engine: 'heuristic';
  stats: { characters: number; words: number; sentences: number; bullets: number; dialogueLines: number; fragments: number };
  characters: { name: string; known?: boolean; role?: string; mentions?: number; evidence?: string }[];
  locations: { name: string; evidence?: string }[];
  events: { index: number; text: string; verbs: string[] }[];
  conflict: { index: number; text: string; signal: string }[];
  emotions: { emotion: string; evidence: string; strength: number }[];
  progression: { stage: string; beats: string[]; at: number }[];
  missing: { kind: string; detail: string; hint: string }[];
  dialogueNotes: string[];
  summary: { premise: string; turn: string };
}
