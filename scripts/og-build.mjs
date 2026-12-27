// Малює всі картинки для соцмереж із тих самих значень, що й сторінки (spec/SPEC-render.md §12).
// Запуск: node scripts/og-build.mjs "<тека site-v2>" <куди писати> [--sources значення.json] [--photo файл]
// --photo: своє головне фото для обкладинки (найбільший файл зі сховища, hero/…-928). Назва картинки врахує його.
// Сайт лише читається (шрифти, лого, фото); писати в його теку скрипт відмовляється.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sniff } from './media-logic.mjs';
import { cardTexts, imageName, pythonPath } from './og-cards.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  if (at < 0) return null;
  const [, value] = args.splice(at, 2);
  return value ?? '';
};
const own = option('--sources');
const photo = option('--photo');
const [siteDir, outDir] = args;
if (!siteDir || !outDir || own === '' || photo === '') {
  console.log('Треба: node scripts/og-build.mjs "<тека site-v2>" <куди писати> [--sources значення.json] [--photo файл]');
  process.exit(1);
}

const inside = (dir, parent) => {
  const path = relative(parent, dir);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
};
const refuse = () => { throw new Error('Картинки пишуться поза текою сайту: спершу гляньте на них, тоді копіюйте'); };
if (inside(resolve(outDir), resolve(siteDir))) refuse();
mkdirSync(outDir, { recursive: true });
if (inside(realpathSync(outDir), realpathSync(siteDir))) refuse();       // і через посилання на теку теж

const python = pythonPath();
if (!python) throw new Error('Потрібен Python із Pillow: вкажіть шлях у OG_PYTHON');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const cards = json(new URL('../site/og.json', import.meta.url));
const sources = json(own ?? new URL('../site/linked/sources.json', import.meta.url));
// своє фото: назву рахуємо з самого файлу (так само, як адмінка), тому старе фото під новою назвою не намалюється
if (photo) {
  const bytes = readFileSync(photo);
  if (!['png', 'webp'].includes(sniff(bytes))) throw new Error('Фото для обкладинки: потрібен PNG чи WebP');
  const id = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
  if (sources['photo.hero'] && sources['photo.hero'] !== id) throw new Error('Файл у --photo не той, що названий у значеннях (photo.hero)');
  sources['photo.hero'] = id;
} else if (sources['photo.hero']) throw new Error('У значеннях вибране своє головне фото: вкажіть його файл через --photo');
const largest = json(new URL('../site/media.json', import.meta.url)).find((s) => s.id === 'hero').files.reduce((a, b) => (b.w > a.w ? b : a));
// спершу всі тексти: негодяще значення зупиняє до того, як намальовано хоч одну картинку
const jobs = cards.map((card) => ({ file: imageName(card, sources), kind: card.kind, text: cardTexts(card, sources), ...(card.kind === 'cover' ? { image: card.image } : { domain: card.domain }), ...(photo && card.kind === 'cover' ? { photo: resolve(photo), size: [largest.w, largest.h] } : {}) }));

const tmp = mkdtempSync(join(tmpdir(), 'og-jobs-'));
try {
  writeFileSync(join(tmp, 'jobs.json'), JSON.stringify(jobs));
  const script = fileURLToPath(new URL('og.py', import.meta.url));
  // значення лише файлом, ніколи в рядку команди
  const run = spawnSync(python, ['-I', '-X', 'utf8', script, join(tmp, 'jobs.json'), resolve(siteDir), resolve(outDir)], { stdio: 'inherit' });
  if (run.status !== 0) process.exitCode = 1;
  else {
    const missing = jobs.filter((j) => !existsSync(join(outDir, `${j.file}.jpg`)));
    if (missing.length) throw new Error(`Не намальовано: ${missing.map((j) => j.file).join(', ')}`);
    console.log(`картинок: ${jobs.length} у ${resolve(outDir)}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
