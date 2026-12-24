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
