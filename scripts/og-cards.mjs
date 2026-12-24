// Картинки для соцмереж (spec/SPEC-render.md §12): тексти з site/og.json, значення й відмінки підставляє той самий
// збирач, що й на сторінках. Назва файлу залежить від того, що на ньому написано.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { withMedia } from './media-slots.mjs';
import { resolve } from './site-render.mjs';

const NAME = /^og-[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Готові рядки картинки. Невідоме чи негодяще значення й описка в дужках зупиняють: на картинці не буде «{price…}».
export function cardTexts(card, sources) {
  const line = (text) => {
    const out = resolve(text, sources);
    if (/[{}]/.test(out)) throw new Error(`Картинка ${card.id}: незрозуміле посилання в «${text}»`);
    return out;
  };
  return Object.fromEntries(Object.entries(card.text).map(([key, value]) => [key, Array.isArray(value) ? value.map(line) : line(value)]));
}

// Обкладинка показує головне фото: своє фото (sources['photo.hero']) теж міняє назву. Без нього відбиток як був.
export function fingerprint(card, sources) {
  const photo = card.kind === 'cover' ? sources['photo.hero'] : undefined;
  if (photo !== undefined && !/^[0-9a-f]{8}$/.test(photo)) throw new Error('Недобра назва головного фото');
  const texts = cardTexts(card, sources);
  return createHash('sha256').update(JSON.stringify(photo ? [texts, photo] : texts)).digest('hex').slice(0, 8);
}

// Поки написане те саме (fp у og.json), назва теперішня; змінилось значення: нова назва, щоб соцмережі не віддали стару з кешу.
export function imageName(card, sources) {
  if (!NAME.test(card.file)) throw new Error(`Недобра назва картинки ${card.file}`);
  const now = fingerprint(card, sources);
  return now === card.fp ? card.file : `${card.file}-${now}`;
}

// джерела для renderPage: назви картинок для міток {{o:…}} у шаблонах
export const withImages = (cards, sources) => ({ ...sources, ...Object.fromEntries(cards.map((c) => [`og.${c.id}`, imageName(c, sources)])) });

// Усі джерела картинок разом: файли фото й назви картинок для соцмереж з одного вибору, щоб вони не розійшлися.
export function siteSources(slots, cards, sources, chosen = {}) {
  const own = chosen.hero?.id;
  return withMedia(slots, withImages(cards, own ? { ...sources, 'photo.hero': own } : sources), chosen);
}

// картинки, на які сторінка посилається, а файлу нема (files: назви в теці img)
export function missingImages(html, files) {
  const used = [...html.matchAll(/\/img\/(og-[a-z0-9-]+\.jpg)/g)].map((m) => m[1]);
  return [...new Set(used.filter((name) => !files.includes(name)))];
}

// Python із Pillow для scripts/og.py: свій у OG_PYTHON, далі venv із HANDOFF, далі системний.
export function pythonPath() {
  const own = [process.env.OG_PYTHON, 'C:/dev/venv-tools/Scripts/python.exe'].find((p) => p && existsSync(p));
  return own ?? ['python3', 'python'].find((p) => spawnSync(p, ['--version']).status === 0) ?? null;
}
