// Правила файлів фото (spec/SPEC-media.md): що приймаємо, яку частину беремо і куди кладемо на полотні місця.
// Чистий модуль без Node і без DOM: ті самі правила для екрана й для тестів.
// це межі входу, щоб браузер не захлинувся; у сховище йдуть лише зменшені копії
export const MAX_BYTES = 30 * 1024 * 1024;
export const MAX_PIXELS = 64e6;
export const MAX_ZOOM = 3;
export const MAX_CHAT_HEIGHT = 4000;
const RIM_PAD = 4;                                    // місце для контуру навколо вирізаної людини

const starts = (bytes, at, list) => list.every((v, i) => bytes[at + i] === v);
export function sniff(bytes) {
  if (starts(bytes, 0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (starts(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])) return 'png';
  if (starts(bytes, 0, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, 8, [0x57, 0x45, 0x42, 0x50])) return 'webp';
  return null;                                        // SVG, GIF, HTML і все інше не приймаємо
}

// Помилка словами для людини або null. head: перші байти файлу.
export function checkFile(head, size) {
  if (!size) return 'Файл порожній.';
  if (!sniff(head)) return 'Підходять лише фото JPG, PNG чи WebP. Цей файл іншого виду.';
  if (size > MAX_BYTES) return 'Файл завеликий: найбільше 30 МБ. Зменште фото й спробуйте ще раз.';
  return null;
}

const largest = (slot) => slot.files.reduce((a, b) => (b.w > a.w ? b : a));

// Файли місця з іншими пропорціями, ніж у найбільшого (картка й обкладинка одного фото): кожному свій кадр.
export function oddFiles(slot) {
  if (slot.kind !== 'photo') return [];
  const top = largest(slot);
  return slot.files.filter((f) => Math.abs((f.w / f.h) / (top.w / top.h) - 1) > 0.01);
}

// picture: { width, height, transparent, box } де box це непрозора частина.
// Малі фото не відхиляємо: їх розтягуємо під місце, а екран попереджає про можливу розмитість.
export function checkPicture(slot, frames, picture) {
  const { width, height, transparent } = picture;
  if (width * height > MAX_PIXELS) return 'У фото забагато пікселів: зменште його (до 64 мегапікселів).';
  if (slot.kind === 'chat') return Math.round((height * largest(slot).w) / width) > MAX_CHAT_HEIGHT ? 'Знімок задовгий: розбийте переписку на кілька знімків.' : null;
  if (slot.kind === 'cutout' && !transparent) return 'Потрібне фото з прозорим фоном (PNG чи WebP): людина вирізана, фону нема.';
  return null;
}

const unit = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);
const scaleBy = (zoom) => (typeof zoom === 'number' && Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(1, zoom)) : 1);

// Одна вісь: size пікселів знімка в місце завширшки room. from і len: що взяти зі знімка; out: скільки це займе на полотні.
function axis(size, room, scale, at) {
  const full = Math.max(1, Math.round(size * scale));
  if (full <= room) return { from: 0, len: size, out: full };
  const len = Math.max(1, Math.min(size, Math.round(room / scale)));
  return { from: Math.round((size - len) * at), len, out: room };
}

// Яку частину фото взяти (src) і куди покласти (dst) на полотні найбільшого розміру місця (canvas).
// focus: що лишати в кадрі, 0…1 по кожній осі. zoom: наближення, 1…MAX_ZOOM.
// mode: 'cover' заповнити, 'contain' вмістити все,
// 'auto': знімок екрана, ширший за екран мокапа, вміщаємо цілим (інакше зрізалися б краї сайту), решту заповнюємо.
// Повертає також fit і at: як покладено насправді.
export function placement(slot, frames, picture, focus, mode = 'auto', zoom = 1) {
  const { width, height, box } = picture;
  const top = largest(slot);
  const z = scaleBy(zoom);
  const spot = (x, y) => ({ x: unit(focus?.x, x), y: unit(focus?.y, y) });
  if (slot.kind === 'chat') {
    const h = Math.max(1, Math.round((height * top.w) / width));
    const at = spot(0.5, 0.5);
    const w = Math.max(1, Math.round(width / z));
    const part = Math.max(1, Math.round(height / z));
    const src = { x: Math.round((width - w) * at.x), y: Math.round((height - part) * at.y), w, h: part };
    return { canvas: { w: top.w, h }, src, dst: { x: 0, y: 0, w: top.w, h }, fit: 'cover', at };
  }
  if (slot.kind === 'cutout') {
    // з боків і зверху лишаємо прозорий край навіть наближену: там контур, і картинка для соцмереж вимагає прозорості
    const room = { w: top.w - RIM_PAD * 2, h: top.h - RIM_PAD };
    const scale = Math.min(room.w / box.w, room.h / box.h) * z;
    const at = spot(0.5, 0);                       // за замовчуванням тримаємо голову
    const x = axis(box.w, room.w, scale, at.x);
    const y = axis(box.h, room.h, scale, at.y);
    const src = { x: box.x + x.from, y: box.y + y.from, w: x.len, h: y.len };
    return { canvas: { w: top.w, h: top.h }, src, dst: { x: Math.round((top.w - x.out) / 2), y: top.h - y.out, w: x.out, h: y.out }, fit: 'cover', at };
  }
  const canvas = { w: top.w, h: top.h };
  const screen = frames[slot.kind]?.screen;
  const area = screen ? { x: screen.x, y: screen.y, w: screen.w, h: screen.h } : { x: 0, y: 0, ...canvas };
  const fit = mode === 'contain' || (mode === 'auto' && screen && width / height > (area.w / area.h) * 1.02) ? 'contain' : 'cover';
  const scale = (fit === 'contain' ? Math.min : Math.max)(area.w / width, area.h / height) * z;
  // знімок екрана за замовчуванням тримаємо за верх (там шапка сайту), фото людини трохи вище середини
  const at = spot(0.5, screen ? 0 : 0.3);
  const x = axis(width, area.w, scale, at.x);
  const y = axis(height, area.h, scale, at.y);
  const dst = { x: area.x + Math.round((area.w - x.out) / 2), y: area.y + Math.round((area.h - y.out) / 2), w: x.out, h: y.out };
  return { canvas, src: { x: x.from, y: y.from, w: x.len, h: y.len }, dst, fit, at };
}
