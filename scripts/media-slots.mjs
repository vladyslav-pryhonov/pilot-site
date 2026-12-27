// Місця для фото й знімків (site/media.json, spec/SPEC-media.md): який файл стоїть у місці й як зветься новий.
// Чистий модуль без Node: його читатиме й браузер.
const ID = /^[0-9a-f]{8}$/;
export const variantName = (slot, width, id) => `m/${slot}-${width}-${id}.webp`;

// Копія для перегляду: кожна <img>, що бере фото з місця, дістає назву місця, щоб перегляд міг її замінити.
export const markPhotos = (html) => html.replace(/<img\b[^>]*>/g, (tag) => {
  const slot = /\ssrc="\/?img\/\{\{m:([a-z0-9_]+)\|w\d+\}\}/.exec(tag)?.[1];
  return slot ? tag.replace(/^<img/, `<img data-pv-photo="${slot}"`) : tag;
});

// pages: { 'index.html': шаблон, … } → на яких сторінках стоїть кожне місце (головна перша).
export function photoPages(slots, pages) {
  const marked = Object.entries(pages).map(([page, html]) => [page, markPhotos(html)]);
  const home = (page) => (page === 'index.html' ? 0 : 1);
  return Object.fromEntries(slots.map((slot) => [slot.id, marked
    .filter(([, html]) => html.includes(` data-pv-photo="${slot.id}"`)).map(([page]) => page)
    .sort((a, b) => home(a) - home(b) || a.localeCompare(b))]));
}

// Джерела для міток {{m:місце|wШирина}}. chosen: { місце: { id, h } }; місце без вибору лишає теперішні файли.
export function withMedia(slots, sources, chosen = {}) {
  const out = { ...sources };
  const known = new Set(slots.map((s) => s.id));
  for (const id of Object.keys(chosen)) if (!known.has(id)) throw new Error(`Немає такого місця для фото: ${id}`);
  for (const slot of slots) {
    const own = Object.hasOwn(chosen, slot.id) ? chosen[slot.id] : null;
    if (own && (typeof own.id !== 'string' || !ID.test(own.id))) throw new Error(`Недобрий файл для місця ${slot.id}`);
    for (const f of slot.files) out[`m.${slot.id}.w${f.w}`] = own ? variantName(slot.id, f.w, own.id) : f.file;
    // знімок переписки буває будь-якої висоти: сторінка мусить знати нову, щоб не стрибати під час завантаження
    if (slot.kind === 'chat') {
      const h = own ? own.h : slot.files[0].h;
      if (!Number.isInteger(h) || h < 1 || h > 4000) throw new Error(`Недобра висота знімка: ${slot.id}`);
      out[`m.${slot.id}.h`] = h;
    }
  }
  return out;
}

// Замість назви файлу мітка місця, щоб заміна дійшла до кожної сторінки. Фото, якого нема в описі, людина поміняти
// не змогла б, тож на ньому зупиняємось.
export function linkPhotos(source, page, slots) {
  const photos = new Map(slots.flatMap((s) => s.files.map((f) => [f.file, `{{m:${s.id}|w${f.w}}}`])));
  return source.replace(/(img\/)((?:[a-z0-9_-]+\/)?[a-z0-9_-]+\.webp)/g, (all, dir, file) => {
    if (!photos.has(file)) throw new Error(`${page}: фото ${file} нема в описі місць (media.json)`);
    return dir + photos.get(file);
  });
}

// Описка в описі місць не має дійти до бази й сайту: назва місця стає шляхом у сховищі (правило 021), а ширина
// частиною назви файлу, тож у межах місця вона мусить бути своя.
export function checkSlots(slots) {
  const bad = (slot, why) => { throw new Error(`Опис місць фото, «${slot?.id}»: ${why}`); };
  const size = (n) => Number.isInteger(n) && n >= 10 && n <= 9999;
  const ids = new Set();
  const names = new Set();
  for (const slot of slots) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(slot.id ?? '') || ids.has(slot.id)) bad(slot, 'недобра чи повторена назва місця');
    ids.add(slot.id);
    if (!Array.isArray(slot.files) || slot.files.length < 1 || slot.files.length > 6) bad(slot, 'файлів має бути від 1 до 6');
    if (new Set(slot.files.map((f) => f.w)).size !== slot.files.length) bad(slot, 'два файли однакової ширини');
    for (const f of slot.files) {
      if (!size(f.w) || !size(f.h)) bad(slot, `недобрий розмір ${f.file}`);
      if (typeof f.file !== 'string' || names.has(f.file)) bad(slot, `файл ${f.file} уже в іншому місці`);
      names.add(f.file);
    }
  }
  return slots;
}
