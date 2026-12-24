// Збирає сайт із даних публікації (spec/SPEC-publish.md, етап 3). Запускається в репозиторії сайту клієнта.
//   node scripts/publish-build.mjs <дані.json> <тека зі статичними файлами> <тека фото зі сховища> <тека-вихід> [--noindex]
// Нічого конкретного про сайт тут нема: шаблони, карти й поля лежать поруч у site/, тож той самий збирач годиться
// кожному клієнту. Будь-яка вада зупиняє все, і на сайті лишається попереднє.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planMedia } from './media-build.mjs';
import { missingImages, siteSources } from './og-cards.mjs';
import { formatRef, renderPage, sourcesFrom, withSame } from './site-render.mjs';

const here = new URL('../', import.meta.url);
const read = (root, path) => readFileSync(new URL(path, root), 'utf8');
const json = (root, path) => JSON.parse(read(root, path));
const fail = (message) => { throw new Error(message); };

// Дані приходять із мережі: перевіряємо форму й те, що зв'язки однакових написів такі самі, як у репозиторії.
export function checkPayload(payload, same) {
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(payload) || !Number.isInteger(payload.publication) || !Number.isInteger(payload.release) || !plain(payload.values)
      || !Array.isArray(payload.links) || (payload.live !== null && !plain(payload.live))) fail('Дані публікації неповні чи зіпсовані');
  const line = (l) => `${l.key} ${l.from} ${l.form ?? '-'}`;
  const theirs = payload.links.map(line).sort().join('\n');
  if (theirs !== same.map(line).sort().join('\n')) fail('Карта однакових написів у базі й репозиторії різна: спершу оновіть репозиторій сайту');
}

// Ціни й контакти, які були на сайті, а тепер інші: у вбудованому вигляді кожного. Значення, яке тепер має інше
// поле, не застаріле. Строки не перевіряємо: «14 днів» стоїть і в гарантії, тобто дало б хибну тривогу.
export function staleValues(files, values, live) {
  if (!live) return [];
  const before = sourcesFrom(live);
  const now = sourcesFrom(values);
  const shown = (sources, key) => {
    if (sources[key] === undefined || sources[key] === null) return [];
    if (/^price\.|^plan\.\d+\.price$/.test(key)) return [formatRef(key, '', sources)];
    if (key === 'contacts.phone') return [sources[key], formatRef(key, 'show', sources)];
    return /^contacts\./.test(key) ? [sources[key]] : [];
  };
  const current = new Set(Object.keys(now).flatMap((key) => shown(now, key)));
  const found = [];
  for (const key of Object.keys(before)) {
    for (const old of shown(before, key)) {
      if (current.has(old)) continue;
      const escaped = old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const money = /^\$\d+$/.test(old);
      // у розмітці для пошуковиків ціна стоїть без «$»
      const patterns = money ? [new RegExp(`${escaped}(?![0-9])`), new RegExp(`"(?:price|minPrice|maxPrice|lowPrice|highPrice)"\\s*:\\s*"?${old.slice(1)}(?![0-9])`)] : [new RegExp(escaped)];
      // коментарі в коді відвідувач і пошуковик не бачать (там бувають нотатки розробника з цінами)
      for (const [name, text] of files) if (patterns.some((p) => p.test(text.replace(/<!--[\s\S]*?-->/g, '').replace(/&nbsp;/g, ' ')))) found.push({ page: name, value: old });
    }
  }
  return found;
}

// Налаштування сайту клієнта (site/publish.json): де він живе. Підшлях (/pilot-site) і своя адреса переписуються
// в готових файлах, шаблони лишаються тими самими. Без налаштування сайт збирається для кореня, як є.
export function placeSite(text, { base = '', sourceOrigin, origin } = {}) {
  let out = text;
  if (sourceOrigin && origin) out = out.split(sourceOrigin).join(origin);
  if (base) {
    // адреси від кореня: атрибути (не «//чужий.сайт») і кожна адреса в srcset
    out = out.replace(/(\s(?:href|src|poster|action)=")\/(?!\/)/g, `$1${base}/`)
      .replace(/(\s(?:image)?srcset=")([^"]*)/g, (all, name, list) => name + list.replace(/(^|,\s*)\/(?!\/)/g, `$1${base}/`));
  }
  return out;
}

const templates = (root, dir) => readdirSync(new URL(dir, root), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? templates(root, `${dir}${e.name}/`) : [`${dir}${e.name}`]));
const EXTRA = ['llms.txt', 'js/page.js', 'js/site.js', 'site.webmanifest'];

// Текстові файли сайту: сторінки, llms.txt, скрипти, манифест. Без запису на диск, щоб перевіряти тестами.
export function buildPages(root, payload, { noindex = false, place = null } = {}) {
  const same = json(root, 'site/same.json');
  checkPayload(payload, same);
  const fields = withSame(json(root, 'site/linked/fields.json'), same);
  const { values } = payload;
  const chosen = Object.fromEntries(Object.entries(values).filter(([k, v]) => k.startsWith('photo.') && v !== null).map(([k, v]) => [k.slice(6), v]));
  const sources = siteSources(json(root, 'site/media.json'), json(root, 'site/og.json'), sourcesFrom(values), chosen);
  const files = new Map();
  for (const file of templates(root, 'site/linked/templates/')) {
    let template = read(root, file);
    if (noindex) template = template.replace(/<head>/, '<head>\n<meta name="robots" content="noindex, nofollow">');
    files.set(file.slice('site/linked/templates/'.length), renderPage(template, fields, values, sources));
  }
  for (const file of EXTRA) files.set(file, renderPage(read(root, `site/linked/${file}`), [], {}, sources));
  const stale = staleValues(files, values, payload.live);
  if (stale.length) fail(`Лишились старі значення: ${stale.slice(0, 5).map((s) => `${s.value} (${s.page})`).join(', ')}`);
  return place ? new Map([...files].map(([name, text]) => [name, placeSite(text, place)])) : files;
}

// Запуск у репозиторії сайту: сторінки, фото, картинки для соцмереж, version.json.
function main(args) {
  const noindex = args.includes('--noindex');
  const [dataFile, assets, photos, outDir] = args.filter((a) => a !== '--noindex');
  if (!outDir) fail('Треба: node scripts/publish-build.mjs <дані.json> <статичні файли> <фото> <тека-вихід> [--noindex]');
  const payload = JSON.parse(readFileSync(dataFile, 'utf8'));
  const place = existsSync(new URL('site/publish.json', here)) ? json(here, 'site/publish.json') : null;
  const files = buildPages(here, payload, { noindex: noindex || Boolean(place?.noindex), place });
  const out = resolve(outDir);
  rmSync(out, { recursive: true, force: true });
  // статичні файли без сторінок і старих картинок для соцмереж: їх складаємо самі, інакше стара ціна лишилась би файлом.
  // CNAME не переносимо ніколи (пілот не має забрати чужий домен).
  cpSync(resolve(assets), out, { recursive: true, filter: (path) => !/\.html$|(^|[\\/])CNAME$|[\\/]og-[^\\/]+\.jpg$/.test(path) });
  const node = (script, list) => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...list], { stdio: 'inherit' });
    if (run.status !== 0) fail(`Не вдалось: ${script}`);
  };
  const tmp = mkdtempSync(join(tmpdir(), 'publish-'));
  try {
    const values = join(tmp, 'values.json');
    writeFileSync(values, JSON.stringify(payload.values));
    if (planMedia(json(here, 'site/media.json'), payload.values).length) node('media-build.mjs', [resolve(photos), values, join(out, 'img')]);
    const sources = join(tmp, 'sources.json');
    const flat = sourcesFrom(payload.values);
    writeFileSync(sources, JSON.stringify(flat));
    const hero = payload.values['photo.hero'];
    const own = hero ? ['--photo', join(resolve(photos), 'hero', `${hero.id}-928.webp`)] : [];
    if (own.length) { flat['photo.hero'] = hero.id; writeFileSync(sources, JSON.stringify(flat)); }
    node('og-build.mjs', [resolve(assets), join(tmp, 'og'), '--sources', sources, ...own]);
    cpSync(join(tmp, 'og'), join(out, 'img'), { recursive: true });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  for (const [name, text] of files) {
    const path = join(out, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const images = existsSync(join(out, 'img')) ? readdirSync(join(out, 'img')) : [];
  for (const [name, text] of files) {
    const missing = missingImages(text, images);
    if (missing.length) fail(`${name}: немає картинки ${missing.join(', ')}`);
  }
  writeFileSync(join(out, 'version.json'), JSON.stringify({ release: payload.release, publication: payload.publication }));
  console.log(`Зібрано: ${files.size} файлів, версія ${payload.release}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
