// Authoring utility. Only called when rebuilding art from a new Blender render.
// Run from a tools directory with sharp installed, e.g. see art/README.md.
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const sharp = require('sharp');
const [input, target = fileURLToPath(new URL('../art/', import.meta.url))] = process.argv.slice(2);
if (!input) throw new Error('Use node scripts/pack-fish.mjs path/to/frames [output]');
const width = 384, height = 288, columns = 9, rows = 8;
const layers = [];
for (let i = 0; i < columns * rows; i++) {
  const file = path.join(input, `fish-${String(i).padStart(3, '0')}.png`);
  const frame = sharp(await readFile(file));
  const meta = await frame.metadata();
  if (meta.width * 3 !== meta.height * 4 || !meta.hasAlpha || meta.width < width)
    throw new Error(`Expected RGBA 4:3 frame at ${file}`);
  const data = await frame.resize(width, height).png().toBuffer();
  layers.push({ input: data, left: (i % columns) * width, top: Math.floor(i / columns) * height });
}

// Use a single global palette so slow moving surfaces don't flicker between frames.
const sheet = await sharp({ create: {
  width: columns * width, height: rows * height, channels: 4,
  background: { r: 0, g: 0, b: 0, alpha: 0 },
} }).composite(layers).png({ palette: true, colours: 256, effort: 9, dither: 0.38 }).toBuffer();
const poster = await sharp(sheet).extract({ left: 0, top: 0, width, height }).png().toBuffer();
await mkdir(target, { recursive: true });
await writeFile(path.join(target, 'swim.png'), sheet);
await writeFile(path.join(target, 'fish.png'), poster);
console.log(`Saved ${layers.length} frames, ${sheet.length} bytes plus ${poster.length} bytes for the poster.`);
