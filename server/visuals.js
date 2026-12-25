import { providerGenerateImage } from './providers.js';

/**
 * Image generation entry point used by the API routes.
 * Delegates to the modular provider adapter (OpenAI-compatible or ComfyUI);
 * see server/providers.js. Speech bubbles and cover text are never rendered
 * by the image model — they are editable application elements (see
 * VisualStudio / manga storyboard endpoints).
 */
export async function generateVisual(options) {
  const { url, model, size, provider } = await providerGenerateImage(options);
  return { url, model, size, provider };
}
