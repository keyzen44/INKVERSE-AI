import { fail } from './security.js';

export async function generateVisual(options) {
  if (!process.env.OPENAI_API_KEY) throw fail(503, 'Image generation is not configured. Set OPENAI_API_KEY and optionally OPENAI_IMAGE_MODEL on the server.');
  const base = process.env.OPENAI_IMAGE_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const url = new URL(`${base.replace(/\/$/, '')}/images/generations`);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) throw fail(503, 'Invalid image provider configuration.');
  const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';
  const size = options.size || '1024x1536';
  const direction = options.kind === 'cover' ? `Book cover artwork. Genre: ${options.genre || 'Fantasy'}. Style: ${options.style || 'Cinematic fantasy'}. Do not include text, titles, or lettering.` : options.kind === 'manga' ? `Manga panel artwork. Style: ${options.style || 'Black-and-white manga'}. Do not include speech bubbles or lettering.` : 'Character portrait. Do not include text.';
  let response;
  try { response = await fetch(url, { method: 'POST', headers: { 'Content-Type':'application/json', Authorization:`Bearer ${process.env.OPENAI_API_KEY}` }, redirect:'error', signal:AbortSignal.timeout(45000), body:JSON.stringify({ model, prompt:`${direction}\n${options.prompt}`, size, n:1, ...(model.startsWith('dall-e') ? { response_format:'b64_json' } : {}) }) }); } catch { throw fail(503, 'Image provider is unavailable right now. Try again later.'); }
  if (!response.ok) throw fail(503, 'Image provider rejected the request. Check the configured model and account access.');
  const json = await response.json().catch(() => null); const encoded = json?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw fail(503, 'Image provider returned no usable image.');
  const bytes = Buffer.from(encoded, 'base64'); if (bytes.length > 3 * 1024 * 1024 || !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw fail(503, 'Image provider returned an unsupported image format.');
  return { url:`data:image/png;base64,${encoded}`, model, size };
}
