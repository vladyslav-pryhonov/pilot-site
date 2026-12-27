// Секрети у файлах, які стають публічними (spec/SPEC-publish-live.md). Значення ніколи не повертається й не
// друкується: лише назва файлу й чим це схоже. Перевірка ловить відомі види ключів, а не будь-який секрет.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const KINDS = [
  ['службовий ключ Supabase', /sb_secret_[A-Za-z0-9_-]{10,}/],
  ['ключ GitHub', /\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_[A-Za-z0-9_]{50,}/],
  ['приватний ключ', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['ключ доступу AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['токен Telegram-бота', /(?<![\w-])\d{8,10}:[A-Za-z0-9_-]{35}(?![\w-])/],
  ['секретний ключ Stripe', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['ключ OpenAI чи Anthropic', /\bsk-(?:ant|proj)-[A-Za-z0-9_-]{24,}/],
];
const BINARY = /\.(png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|mp4|webm|mp3|pdf|zip)$/i;

// ключ старого зразка (JWT): публічний «anon» дозволений, «service_role» ні
function serviceJwt(text) {
  for (const [, body] of text.matchAll(/\beyJ[A-Za-z0-9_-]+\.(eyJ[A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+/g)) {
    try { if (JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).role === 'service_role') return true; } catch { /* не токен */ }
  }
  return false;
}

export function secretKinds(text) {
  const found = KINDS.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind);
  if (serviceJwt(text)) found.push('службовий ключ Supabase (JWT)');
  return found;
}

export const findSecrets = (dir, files) => files.filter((file) => !BINARY.test(file))
  .flatMap((file) => secretKinds(readFileSync(join(dir, file), 'utf8')).map((kind) => ({ file, kind })));
