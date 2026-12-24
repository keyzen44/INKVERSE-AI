import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const books = [
  ['thirteenth-hour', ['THE THIRTEENTH', 'HOUR']], ['kingdom-forgot-name', ['THE KINGDOM', 'THAT FORGOT', 'ITS NAME']], ['letters-from-tomorrow', ['LETTERS FROM', 'TOMORROW']], ['girl-collected-storms', ['THE GIRL WHO', 'COLLECTED STORMS']], ['last-library-earth', ['THE LAST LIBRARY', 'ON EARTH']], ['silent-portrait', ['THE SILENT', 'PORTRAIT']], ['stars-went-missing', ['WHEN THE STARS', 'WENT MISSING']], ['city-beneath-rain', ['THE CITY', 'BENEATH THE RAIN']], ['memory-merchant', ['THE MEMORY', 'MERCHANT']], ['garden-unfinished-dreams', ['THE GARDEN OF', 'UNFINISHED DREAMS']],
];
const output = path.join(root, 'public/assets/originals'); fs.mkdirSync(output, { recursive: true });
for (const [slug, lines] of books) {
  const source = path.join(root, 'artifacts/originals/art', `${slug}.jpg`), target = path.join(output, `${slug}.jpg`);
  if (!fs.existsSync(source)) { if (fs.existsSync(target)) continue; throw new Error(`Missing artwork ${source}`); }
  const gradient = path.join(output, `${slug}-gradient.png`);
  execFileSync('convert', ['-size','1024x1536','gradient:rgba(3,7,14,0.85)-rgba(3,7,14,0.0)', '-rotate','0', gradient]);
  const args = [source, '-resize','1024x1536!', gradient, '-compose','over','-composite', '-fill','rgba(3,7,14,0.70)', '-draw','rectangle 0,1320 1024,1536', '-stroke','none', '-gravity','North'];
  lines.forEach((line, index) => { const size = line.length > 16 ? 57 : 66; args.push('-font','DejaVu-Serif-Bold','-pointsize',String(size),'-fill','rgba(0,0,0,0.8)','-annotate',`+2+${72 + index * 78}`,line,'-fill','#fff3d6','-annotate',`+0+${68 + index * 78}`,line); });
  args.push('-font','DejaVu-Sans','-pointsize','29','-fill','#e8d2a0','-gravity','South','-annotate','+0+72','I N K V E R S E   O R I G I N A L S','-font','DejaVu-Sans','-pointsize','15','-fill','#eee1c5','-annotate','+0+32','O R I G I N A L   F I C T I O N','-quality','88',target);
  execFileSync('convert', args); fs.unlinkSync(gradient); console.log(`Cover: ${slug}`);
}
