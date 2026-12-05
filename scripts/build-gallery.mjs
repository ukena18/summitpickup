import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../public/photos/', import.meta.url));
const valid = /\.(jpe?g|png|webp|avif|gif)$/i;
async function walk(dir, parts = []) {
  const out = [];
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    if (entry.name.startsWith('.')) continue;
    const pathParts = [...parts, entry.name];
    if (entry.isDirectory()) out.push(...await walk(join(dir, entry.name), pathParts));
    else if (entry.isFile() && valid.test(entry.name)) out.push('/photos/' + pathParts.map(encodeURIComponent).join('/'));
  }
  return out;
}
const paths = (await walk(root)).sort((a,b) => {
  const hero = p => /^\/photos\/hero\.(jpe?g|png|webp|avif|gif)$/i.test(p);
  return Number(hero(b)) - Number(hero(a)) || a.localeCompare(b, undefined, {numeric: true});
});
const previews = new Set(await readdir(join(root, '../previews')).catch(() => []));
const gallery = paths.map(src => {
  const name = src.slice('/photos/'.length);
  const preview = width => previews.has(decodeURIComponent(name) + '.' + width + '.jpg')
    ? '/previews/' + name + '.' + width + '.jpg' : src;
  return {src, slide: preview(1200), thumb: preview(420)};
});
await writeFile(join(root, 'gallery.json'), JSON.stringify(gallery, null, 2) + '\n');
console.log('Photo gallery ready: ' + paths.length + ' image(s)');
