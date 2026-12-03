// Génère les icônes PNG de l'installation (Android et iPhone) à partir de public/icon.svg.
// Usage : npm run icons   (nécessite la dépendance de dev « sharp »)
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = await readFile(path.join(root, 'public', 'icon.svg'));
const outDir = path.join(root, 'public', 'icons');
await mkdir(outDir, { recursive: true });

const targets = [
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 },
  { file: 'apple-touch-icon.png', size: 180 },
];

for (const t of targets) {
  await sharp(svg, { density: 384 }).resize(t.size, t.size).png().toFile(path.join(outDir, t.file));
}

// Version maskable : contenu réduit dans la zone de sécurité (80 %) sur fond plein.
const inner = await sharp(svg, { density: 384 }).resize(410, 410).png().toBuffer();
await sharp({
  create: { width: 512, height: 512, channels: 4, background: '#007AFF' },
})
  .composite([{ input: inner, top: 51, left: 51 }])
  .png()
  .toFile(path.join(outDir, 'icon-512-maskable.png'));

console.log('Icônes générées dans', outDir);
