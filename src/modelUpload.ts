import { apiUrl } from './api';

const CHUNK_BYTES = 3 * 1024 * 1024;

async function readError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: string } | null;
  return body?.error || `Upload failed (${response.status}).`;
}

/**
 * Upload a model in bounded chunks. Vercel rejects request bodies above
 * 4.5 MB, so the normal single-request upload cannot carry the 25 MB models
 * supported by the editor. Chunk metadata is persisted server-side, which
 * keeps the upload resumable across a cold start.
 */
export async function uploadModelInChunks(
  basePath: string,
  query: string,
  file: File,
  token: string | null,
  onProgress?: (fraction: number) => void,
): Promise<{ model: { name: string; format: string; size: number; uploadedAt: string }; design: unknown }> {
  const suffix = query ? `?${query}` : '';
  const headers = (extra: Record<string, string> = {}) => ({ ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra });
  const init = await fetch(apiUrl(`${basePath}/chunks${suffix}`), {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name: file.name, size: file.size }),
  });
  if (!init.ok) throw new Error(await readError(init));
  const started = await init.json() as { uploadId: string };
  const total = Math.ceil(file.size / CHUNK_BYTES);
  for (let index = 0; index < total; index += 1) {
    const chunk = file.slice(index * CHUNK_BYTES, Math.min(file.size, (index + 1) * CHUNK_BYTES));
    const response = await fetch(apiUrl(`${basePath}/chunks/${started.uploadId}/${index}${suffix}`), {
      method: 'PUT',
      headers: headers({ 'Content-Type': 'application/octet-stream' }),
      body: chunk,
    });
    if (!response.ok) throw new Error(await readError(response));
    onProgress?.((index + 1) / total);
  }
  const complete = await fetch(apiUrl(`${basePath}/chunks/${started.uploadId}/complete${suffix}`), {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: '{}',
  });
  if (!complete.ok) throw new Error(await readError(complete));
  return complete.json();
}

export const MODEL_CHUNK_BYTES = CHUNK_BYTES;
