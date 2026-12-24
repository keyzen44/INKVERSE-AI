import { chromium as playwright } from '@playwright/test';
import chromium from '@sparticuz/chromium';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

function extractTar(buffer, directory) {
  for (let offset = 0; offset + 512 <= buffer.length;) {
    const header = buffer.subarray(offset, offset + 512);
    if (!header.some(byte => byte !== 0)) break;
    const name = header.subarray(0, 100).toString().split('\0')[0];
    const size = parseInt(header.subarray(124, 136).toString().replace(/\0/g, '').trim(), 8) || 0;
    const type = header[156];
    if (name && (type === 0 || type === 48) && !name.split('/').some(part => part === '..' || part === '.')) {
      const target = path.join(directory, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buffer.subarray(offset + 512, offset + 512 + size), { mode: 0o755 });
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
}

// Chromium reports this performance diagnostic when headless screenshots read pixels from WebGL.
// Keep all other browser warnings actionable; application errors are never filtered.
export const isActionableWarning = message => message.type() === 'warning' && !(message.text().includes('GL Driver Message') && message.text().includes('GPU stall due to ReadPixels'));

export async function launchBrowser() {
  const explicit = process.env.INKVERSE_BROWSER_EXECUTABLE;
  if (explicit) return playwright.launch({ executablePath: explicit, headless: true });
  const installed = playwright.executablePath();
  if (fs.existsSync(installed)) return playwright.launch({ headless: true });
  if (process.platform === 'linux') {
    const directory = path.join(os.tmpdir(), 'inkverse-chromium-libs');
    const archive = path.resolve('node_modules/@sparticuz/chromium/bin/al2023.tar.br');
    if (fs.existsSync(archive)) {
      fs.mkdirSync(directory, { recursive: true });
      if (!fs.existsSync(path.join(directory, 'lib/libnss3.so'))) extractTar(zlib.brotliDecompressSync(fs.readFileSync(archive)), directory);
      return playwright.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: true, env: { ...process.env, LD_LIBRARY_PATH: `${path.join(directory, 'lib')}${path.delimiter}${process.env.LD_LIBRARY_PATH || ''}` } });
    }
  }
  throw new Error('Playwright Chromium is not installed. Run npx playwright install chromium (or set INKVERSE_BROWSER_EXECUTABLE).');
}
