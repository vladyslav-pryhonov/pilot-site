// Тека справжнього сайту (spec/SPEC-publish-live.md): що з неї їде на сайт. Правило одне: нічого не зникає й не
// з'являється мовчки. Усе, чого опис не назвав службовим (skip), копіюється як є; те, що GitHub віддавав би інакше,
// ніж тепер, зупиняє все з назвою файлу. Цим переліком користуються перенесення, збірка на GitHub і звірка.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// ніколи не їде на сайт: службове git і GitHub, наша тека, CNAME (зі збіркою через Actions він не діє)
export const SERVICE = ['.git', '.github', '_publish', '.gitignore', '.gitattributes', '.nojekyll', 'CNAME'];
const PAGE = /\.html?$/i;
const fail = (message) => { throw new Error(message); };

export function checkPaths(list, what) {
  if (!Array.isArray(list)) fail(`${what}: має бути перелік`);
  for (const path of list) if (typeof path !== 'string' || !path || /^\/|\\|(^|\/)\.\.?(\/|$)/.test(path)) fail(`${what}: недобрий шлях ${JSON.stringify(path)}`);
  return list;
}

// Jekyll (без .nojekyll він складає сайт із гілки) переписує файли, що починаються з «---»
function frontMatter(path) {
  const head = Buffer.alloc(8);
  const fd = openSync(path, 'r');
  const size = readSync(fd, head, 0, head.length, 0);
  closeSync(fd);
  return /^\ufeff?---\r?\n/.test(head.subarray(0, size).toString('utf8'));
}

// skip: назви файлів і тек від кореня («README.md», «tools/»). used: які з них справді щось пропустили.
export function listSite(dir, { skip = [] } = {}) {
  const rules = new Map(checkPaths(skip, 'skip').map((s) => [s.replace(/\/$/, ''), s]));
  const jekyll = !existsSync(join(dir, '.nojekyll'));
  const files = [];
  const used = new Set();
  const walk = (parent) => {
    for (const name of readdirSync(join(dir, parent)).sort()) {
      const path = parent ? `${parent}/${name}` : name;
      if (!parent && SERVICE.includes(name)) continue;
      if (rules.has(path)) { used.add(rules.get(path)); continue; }
      const stat = lstatSync(join(dir, path));
      if (stat.isSymbolicLink()) fail(`«${path}»: посилання на інший файл. Замініть його самим файлом.`);
      if (name.startsWith('.')) fail(`«${path}»: прихований файл, збірка GitHub його не візьме. Якщо він не потрібен на сайті, додайте в skip.`);
      if (jekyll && name.startsWith('_')) fail(`«${path}»: такі файли GitHub зараз не віддає, а після увімкнення віддавав би. Додайте в skip.`);
      if (stat.isDirectory()) { walk(path); continue; }
      if (jekyll && frontMatter(join(dir, path))) fail(`«${path}» починається з «---»: цей сайт складає Jekyll, такий поки не підтримуємо.`);
      files.push(path);
    }
  };
  walk('');
  if (!files.length) fail(`У «${dir}» нема файлів сайту`);
  if (files.includes('version.json')) fail('У сайту вже є version.json: це ім’я займає збірка');
  return { files, used };
}

// кінці рядків не рахуємо: Windows міняє їх під час клонування, а зміну напису чи розмітки видно однаково
export const pageHash = (path) => createHash('sha256').update(readFileSync(path, 'utf8').replace(/\r\n/g, '\n')).digest('hex');

// pages: { файл: відбиток } сторінки з полями (складаються з шаблонів); asis: сторінки, що копіюються як є.
export function checkPages(dir, files, { pages, asis = [] }) {
  checkPaths(asis, 'asis');
  const names = Object.keys(pages ?? {});
  if (!names.length) fail('Нема жодної сторінки з полями');
  const both = names.filter((name) => asis.includes(name));
  if (both.length) fail(`Сторінка і з полями, і «як є»: ${both.join(', ')}`);
  const unknown = files.filter((f) => PAGE.test(f) && !Object.hasOwn(pages, f) && !asis.includes(f));
  if (unknown.length) fail(`Невідомі сторінки: ${unknown.join(', ')}. Кожна мусить бути в pages (з полями) або в asis.`);
  for (const name of names) {
    if (!files.includes(name)) fail(`Сторінки ${name} нема в теці сайту`);
    // правку в сторінці з полями збірка не візьме: мовчки загубити її не можна
    if (pageHash(join(dir, name)) !== pages[name]) fail(`Сторінку ${name} змінили після підключення: ця правка не потрапить на сайт. Поверніть як було або підключіть сторінку знову.`);
  }
}
