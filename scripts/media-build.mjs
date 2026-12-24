// Фото зі сховища перед тим, як вони потраплять на сайт (spec/SPEC-media.md §5): браузеру й сховищу не віримо,
// тож кожен файл відкриваємо, перевіряємо й перекодовуємо заново (scripts/media-verify.py). Одна вада зупиняє все.
//   node scripts/media-build.mjs <тека з файлами зі сховища> <values.json> <тека-вихід>
// values.json: значення полів, як у версії вмісту ({"photo.hero": {"id": "1a2b3c4d"}, …}); інші ключі пропускаються.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { variantName, withMedia } from './media-slots.mjs';
import { pythonPath } from './og-cards.mjs';

// Які файли потрібні: from (без розширення, у сховищі), to (як назве його сторінка), точний розмір і чи мусить бути прозорий фон.
export function planMedia(slots, values) {
  const chosen = {};
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith('photo.') && value !== null) chosen[key.slice('photo.'.length)] = value;
  }
  withMedia(slots, {}, chosen);                        // чуже місце, недобра назва чи висота: помилка тут
  return slots.filter((slot) => Object.hasOwn(chosen, slot.id)).flatMap((slot) => slot.files.map((file) => {
    const { id, h } = chosen[slot.id];
    return { slot: slot.id, from: `${slot.id}/${id}-${file.w}`, to: variantName(slot.id, file.w, id), w: file.w, h: slot.kind === 'chat' ? h : file.h, alpha: slot.kind === 'cutout' };
  }));
}

function main([srcDir, valuesFile, outDir]) {
  if (!outDir) throw new Error('Треба: node scripts/media-build.mjs <тека з файлами> <values.json> <тека-вихід>');
  const slots = JSON.parse(readFileSync(new URL('../site/media.json', import.meta.url), 'utf8'));
  const jobs = planMedia(slots, JSON.parse(readFileSync(valuesFile, 'utf8')));
  const python = pythonPath();
  if (!python) throw new Error('Потрібен Python із Pillow: вкажіть шлях у OG_PYTHON');
  const tmp = mkdtempSync(join(tmpdir(), 'media-jobs-'));
  try {
    writeFileSync(join(tmp, 'jobs.json'), JSON.stringify(jobs));
    const script = fileURLToPath(new URL('media-verify.py', import.meta.url));
    const run = spawnSync(python, ['-I', '-X', 'utf8', script, join(tmp, 'jobs.json'), resolve(srcDir), resolve(outDir)], { stdio: 'inherit' });
    process.exitCode = run.status ?? 1;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
