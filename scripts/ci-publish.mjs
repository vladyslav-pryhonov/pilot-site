// Крок збірки в репозиторії сайту (GitHub Actions): бере дані публікації у функції publish-data, качає фото, збирає,
// звітує. Функція впізнає збірку за токеном OIDC від GitHub: жодних секретів у репозиторії нема.
//   node scripts/ci-publish.mjs build    |    node scripts/ci-publish.mjs report done|failed
// Значення й тимчасові посилання ніколи не друкуються: репозиторій і журнал збірки можуть бути публічні.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (message) => { throw new Error(message); };
const env = (name) => process.env[name] || fail(`Немає налаштування ${name}`);
const PHOTO = /^[a-z0-9_]+\/[0-9a-f]{8}-\d{1,4}\.(webp|png)$/;
const MAX_PHOTO = 6 * 1024 * 1024;

export function publicationId(raw) {
  if (!/^[1-9]\d{0,11}$/.test(String(raw ?? ''))) fail('Номер публікації записаний неправильно');
  return Number(raw);
}

async function oidcToken(audience) {
  const url = `${env('ACTIONS_ID_TOKEN_REQUEST_URL')}&audience=${encodeURIComponent(audience)}`;
  const res = await fetch(url, { headers: { Authorization: `bearer ${env('ACTIONS_ID_TOKEN_REQUEST_TOKEN')}` } });
  if (!res.ok) fail(`GitHub не видав токен (${res.status})`);
  return (await res.json()).value;
}

async function call(body) {
  const url = env('PUBLISH_DATA_URL');
  if (!url.startsWith('https://')) fail('Адреса функції мусить бути https');
  const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await oidcToken(url)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) fail(`Функція відповіла ${res.status}`);
  return res.json();
}

async function download(photos, dir) {
  for (const photo of photos) {
    if (!PHOTO.test(photo?.path) || !String(photo.url).startsWith('https://')) fail('Негодящий опис фото');
    const res = await fetch(photo.url, { redirect: 'error' });
    if (!res.ok) fail(`Фото не скачалось: ${photo.path} (${res.status})`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_PHOTO) fail(`Фото завелике: ${photo.path}`);
    const out = join(dir, photo.path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
  }
}

async function build() {
  const publication = publicationId(env('PUBLICATION'));
  const { payload, photos = [] } = await call({ action: 'data', publication });
  mkdirSync('work/photos', { recursive: true });
  writeFileSync('work/payload.json', JSON.stringify(payload));
  await download(photos, 'work/photos');
  const script = fileURLToPath(new URL('publish-build.mjs', import.meta.url));
  // де лежать файли сайту: у навчальній копії assets/, у справжнього сайту корінь репозиторію (SITE_DIR=..)
  const run = spawnSync(process.execPath, [script, 'work/payload.json', process.env.SITE_DIR || 'assets', 'work/photos', 'out'], { encoding: 'utf8' });
  process.stdout.write(run.stdout ?? '');
  if (run.status !== 0) {
    const reason = (run.stderr ?? '').trim().split('\n')[0].slice(0, 400) || 'Збірка не вдалась';
    writeFileSync('work/reason.txt', reason);
    fail(reason);
  }
}

async function report(status) {
  if (!['done', 'failed'].includes(status)) fail('Невідомий стан');
  const publication = publicationId(env('PUBLICATION'));
  const note = status === 'failed' ? (existsSync('work/reason.txt') ? readFileSync('work/reason.txt', 'utf8') : 'Не вдалось викласти сайт') : null;
  await call({ action: 'report', publication, status, note });
}

const [action, arg] = process.argv.slice(2);
if (action) {
  (action === 'build' ? build() : action === 'report' ? report(arg) : Promise.reject(new Error('build або report')))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
