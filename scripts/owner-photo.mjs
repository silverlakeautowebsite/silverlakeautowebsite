// Builds the owner photo of the About page from the original (read only, never changed):
// assets/owner-abanoub.webp (quality 80) and assets/owner-abanoub.jpg (fallback), both 1320 px wide.
// Usage: node scripts/owner-photo.mjs D:/silverlake-owner/owner-abanoub-full.jpg
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const src = process.argv[2];
if (!src) { console.error('usage: node scripts/owner-photo.mjs <source.jpg>'); process.exit(1); }
const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const base = sharp(src).rotate().resize({ width: 1320, withoutEnlargement: true });
const a = await base.clone().webp({ quality: 80 }).toFile(join(assets, 'owner-abanoub.webp'));
const b = await base.clone().jpeg({ quality: 82, mozjpeg: true, progressive: true }).toFile(join(assets, 'owner-abanoub.jpg'));
console.log('webp', a.width + 'x' + a.height, a.size, 'jpg', b.width + 'x' + b.height, b.size);
