/*
 * Browser-side image normalisation for API uploads.
 *
 * Vercel Functions reject request bodies over 4.5 MB before Express sees them.
 * The Image Studio accepts files up to 8 MB, so large PNGs must be resized and
 * re-encoded in the browser before they are sent as a base64 data URL. Small
 * images are passed through byte-for-byte (including their original format).
 */
const MAX_DATA_URL_CHARS = 3_200_000;

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read that image.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That image could not be decoded.'));
    image.src = source;
  });
}

function canvasDataUrl(image: HTMLImageElement, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot resize images.');
  context.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL('image/webp', 0.86);
}

/**
 * Return a data URL that fits inside the Vercel request limit, resizing only
 * when necessary. Rejects with a user-facing message if no candidate fits.
 */
export async function prepareImageUpload(file: File): Promise<{ dataUrl: string; name: string }> {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) throw new Error('Use a PNG, JPEG, or WebP image.');
  const original = await readFileAsDataUrl(file);
  if (original.length <= MAX_DATA_URL_CHARS) return { dataUrl: original, name: file.name };
  const image = await loadImage(original);
  const longest = Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height) || 1;
  for (const maxDimension of [2048, 1600, 1280, 1024, 768]) {
    const scale = Math.min(1, maxDimension / longest);
    const width = Math.max(1, Math.round((image.naturalWidth || image.width) * scale));
    const height = Math.max(1, Math.round((image.naturalHeight || image.height) * scale));
    const candidate = canvasDataUrl(image, width, height);
    if (candidate.length <= MAX_DATA_URL_CHARS) return { dataUrl: candidate, name: file.name.replace(/\.[^.]+$/, '') + '.webp' };
  }
  throw new Error('That image is too large to upload. Resize it below 8 MB and try again.');
}
