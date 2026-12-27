// Збирає сторінку з шаблону й значень (spec/SPEC-texts.md, SPEC-render.md). Значення людини ніколи не стає кодом:
// тут єдине місце, де вони потрапляють на сторінку, і кожне екранується за тим, куди йде.
//   {{t:ключ}} текст, {{a:ключ}} атрибут, {{j:ключ}} рядок JSON-LD: значення текстового поля.
//   {{v:посилання|формат}} HTML, {{q:…}} усередині рядка JSON чи JavaScript, {{n:…}} число, {{l:…}} звичайний текст (llms.txt):
//   значення з одного джерела (ціна, строк, контакт, абонемент).
//   {{s:ключ|sq}}, {{s:ключ|dq}} значення поля всередині рядка JavaScript в одинарних чи подвійних лапках.
//   {{o:картинка}} назва картинки для соцмереж: залежить від значень на ній (scripts/og-cards.mjs).
//   {{m:місце|wШирина}} файл фото в цьому місці, {{m:місце|h}} його висота (scripts/media-slots.mjs).
// Посилання в тексті поля має вигляд {price.fast.landing} чи {terms.fast_days|dw-g}.
// Оформлення в тексті ({1}…{/1}, {2/}) це посилання на теги з опису поля: людина може їх переставити чи прибрати,
// але не може дописати новий тег чи атрибут.

const MARK = /\{\{([tajvqnloms]):([a-z0-9_.]+)(?:\|([a-z0-9-]+))?\}\}/g;
const TOKEN = /\{(\/?)(\d+)(\/?)\}/g;
export const REF = /\{((?:price|terms|contacts|plan)(?:\.[a-z0-9_]+)+)(?:\|([a-z-]+))?\}/g;

// «Це інша сума» (spec/SPEC-studio-finish.md): людина сказала, що тут не наше значення. На сайт іде сам текст.
export const KEPT = /\{=([^{}]{1,200})\}/g;
const PART = new RegExp(`${KEPT.source}|${REF.source}`, 'g');

const escapeText = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');
const escapeAttr = (value) => escapeText(value).replace(/"/g, '&quot;');
// «<» у JSON-LD записуємо як \u003c, щоб «</script>» у тексті не закрило скрипт.
const escapeJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
// Усередині вже відкритих лапок JSON чи JavaScript (будь-яких): усе небезпечне як \uXXXX, це читають обидві мови.
const escapeQuoted = (value) => value.replace(/[\\'"`<>&\n\r\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// Значення поля всередині рядка скрипта: екрануємо лише те, що може вийти з рядка чи з тега <script>, тож
// звичайний напис (з апострофом у подвійних лапках) лишається знак у знак.
const escapeScript = (value, quote) => value.replace(/[\\\n\r\u2028\u2029<>]|['"]/g, (c) => {
  if (c === '\\') return '\\\\';
  if (c === '"' || c === "'") return (c === '"') === (quote === 'dq') ? `\\${c}` : c;
  return `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
});

// ---------- джерела значень і їхній вигляд ----------
const plural = (n, [one, few, many]) => {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};
// слово після числа: називний (dw, hw), родовий після «від», «до», «з» (-g), знахідний після «за», «через» (hw-a)
export const WORDS = {
  dw: ['день', 'дні', 'днів'], 'dw-g': ['дня', 'днів', 'днів'],
  hw: ['година', 'години', 'годин'], 'hw-a': ['годину', 'години', 'годин'], 'hw-g': ['години', 'годин', 'годин'],
};

export function refKind(key) {
  if (/^price\.|^plan\.\d+\.price$/.test(key)) return 'money';
  if (/^terms\.|^plan\.\d+\.hours$/.test(key)) return 'count';
  if (key === 'contacts.phone') return 'phone';
  if (key === 'contacts.email' || /^plan\.\d+\.(name|response)$/.test(key)) return 'text';
  return 'link';
}

export function formatRef(key, format, sources) {
  if (!sources || !Object.hasOwn(sources, key)) throw new Error(`Немає значення для посилання ${key}`);
  const raw = sources[key];
  const kind = refKind(key);
  const bad = () => { throw new Error(`Значення ${key} не годиться для формату «${format}»`); };
  if (kind === 'money' || kind === 'count') {
    if (!Number.isInteger(raw) || raw < 0) bad();
    if (format === 'num') return String(raw);
    if (kind === 'money' && format === 'sp') return String(raw).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');   // «3 200», як пишуть у гривнях
    if (kind === 'money') return format === '' ? `$${raw}` : bad();
    if (format === '') return String(raw);
    return Object.hasOwn(WORDS, format) ? plural(raw, WORDS[format]) : bad();
  }
  if (typeof raw !== 'string') bad();
  if (kind === 'phone') {
    if (!/^\+\d{7,15}$/.test(raw)) bad();
    if (format === '' || format === 'tel') return raw;
    if (format !== 'show') bad();
    const d = raw.slice(3);
    return /^\+380\d{9}$/.test(raw) ? `+38 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8)}` : raw;
  }
  if (kind === 'text') {
    if (format === '') return raw;
    if (format === 'cap') return raw.charAt(0).toUpperCase() + raw.slice(1);
    // коротко, без уточнення в дужках («у день звернення»); «short-mid» ще й «в» після голосної посеред речення
    const short = raw.replace(/\s*\([^)]*\)$/, '');
    if (format === 'short') return short;
    return format === 'short-mid' ? short.replace(/^у /, 'в ') : bad();
  }
  if (!/^https:\/\/[^\s"'<>\\]+$/.test(raw)) bad();
  if (format === '') return raw;
  const nick = raw.replace(/[?#].*$/, '').split('/').filter(Boolean).at(-1).replace(/^@/, '');
  if (format === 'handle') return `@${nick}`;
  return format === 'nick' ? nick : bad();
}

// Ціна, строк чи контакт, а не напис сторінки з такою самою назвою: «contacts.phone» так, а «contacts.page.h1_1»
// (текст на сторінці «Контакти») ні. Ціни й строки в базі це числа, написи рядки.
const isValue = (key, value) => (key.startsWith('contacts.') ? /^contacts\.[a-z0-9_]+$/.test(key) : /^(price|terms)\./.test(key) && typeof value !== 'string');

// Значення з бази -> джерела для посилань. Абонементи нумеруються за порядком, як картки на сайті.
export function sourcesFrom(values) {
  const out = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && isValue(key, value)) out[key] = value;
  }
  (values['support.plans'] ?? []).forEach((plan, i) => {
    for (const part of ['name', 'price', 'hours', 'response']) out[`plan.${i + 1}.${part}`] = plan[part];
  });
  return out;
}

// Текст із посиланнями: і звичайні шматки, і підставлені значення екрануються однаково. Один прохід: значення вдруге не читається.
function literal(text, sources, escape) {
  let out = '';
  let at = 0;
  for (const m of text.matchAll(PART)) {
    out += escape(text.slice(at, m.index)) + escape(m[1] ?? formatRef(m[2], m[3] ?? '', sources));
    at = m.index + m[0].length;
  }
  return out + escape(text.slice(at));
}
export const resolve = (text, sources) => literal(text, sources, (s) => s);

function valueOf(values, key) {
  if (!Object.hasOwn(values, key) || typeof values[key] !== 'string') throw new Error(`Немає значення для поля ${key}`);
  return values[key];
}

// Один прохід по коду з шаблону: підставлене значення вдруге не читається, тож «{{t:…}}» у тексті лишається текстом.
function fillAttributes(code, values, sources) {
  return code.replace(MARK, (all, kind, key, format) => {
    if (kind === 'a') return escapeAttr(resolve(valueOf(values, key), sources));
    return kind === 'v' ? escapeAttr(formatRef(key, format ?? '', sources)) : all;
  });
}

// Текст з оформленням: кожен тег не більше разу й лише правильно вкладений, інакше сторінку не збираємо.
export function renderText(value, tokens, values = {}, sources = {}) {
  const known = new Map((tokens ?? []).map((t) => [t.n, t]));
  const used = new Set();
  const open = [];
  let out = '';
  let at = 0;
  for (const m of value.matchAll(TOKEN)) {
    const [text, closing, digits, single] = m;
    const token = known.get(Number(digits));
    if (!token || (closing && single)) continue;                         // не наша мітка: звичайний текст
    out += literal(value.slice(at, m.index), sources, escapeText);
    at = m.index + text.length;
    if (closing) {
      if (open.pop() !== token.n) throw new Error(`Оформлення ${text} закрито не там, де відкрито`);
      out += token.close;
      continue;
    }
    if (used.has(token.n)) throw new Error(`Оформлення ${text} вжито двічі`);
    if (Boolean(single) !== (token.close === undefined)) throw new Error(`Оформлення ${text} записано не так`);
    used.add(token.n);
    if (!single) open.push(token.n);
    out += fillAttributes(token.open, values, sources);
  }
  if (open.length) throw new Error('Оформлення не закрито');
  return out + literal(value.slice(at), sources, escapeText);
}

// ---------- однакові написи (spec/SPEC-same.md) ----------
// Дубль бере значення головного поля: `plain` без оформлення, `quoted` ще й у лапках. Оформлення й теги в дубля свої.
export function sameValue(value, form) {
  if (typeof value !== 'string' || !form) return value;
  const plain = value.replace(TOKEN, '');
  return form === 'quoted' ? `«${plain}»` : plain;
}
// Описи полів із зв'язками з карти site/same.json (у базі ті самі зв'язки лежать у самих описах).
export function withSame(fields, same) {
  const links = new Map(same.map((pair) => [pair.key, pair]));
  return fields.map((f) => (links.has(f.key) ? { ...f, same_as: links.get(f.key).from, same_form: links.get(f.key).form ?? null } : f));
}
// Своє значення дубля не читається ніколи: немає головного, то немає значення і збірка зупиняється.
function linkedValues(fields, values) {
  const out = { ...values };
  for (const f of fields) {
    if (!f.same_as) continue;
    if (Object.hasOwn(values, f.same_as)) out[f.key] = sameValue(values[f.same_as], f.same_form);
    else delete out[f.key];
  }
  return out;
}

// ---------- списки: відгуки, питання (spec/SPEC-lists.md) ----------
// {{each:ключ}}перший пункт{{rest}}решта{{sep}}проміжок{{/each}}. Усередині пункту: {{i:поле}} текст, {{ij:поле}} рядок
// JSON-LD, {{letter:поле}} перша літера, {{opt:поле}}…{{/opt}} частина, якої нема без значення.
const EACH = /\{\{each:([a-z0-9_.]+)\}\}([\s\S]*?)\{\{\/each\}\}/g;
const PIECE = /\{\{opt:([a-z0-9_]+)\}\}([\s\S]*?)\{\{\/opt\}\}|\{\{(i|ij|letter):([a-z0-9_]+)\}\}/g;

function renderItem(template, item, sources) {
  return template.replace(PIECE, (all, optional, inner, kind, field) => {
    if (optional) return item[optional] ? renderItem(inner, item, sources) : '';
    const value = item[field] ?? '';
    if (typeof value !== 'string') throw new Error(`Пункт списку: «${field}» не текст`);
    if (kind === 'ij') return escapeJson(resolve(value, sources));
    if (kind === 'letter') return escapeText(Array.from(resolve(value, sources).trim())[0]?.toUpperCase() ?? '');
    return literal(value, sources, escapeText);
  });
}

function renderList(key, body, values, sources) {
  const list = values[key];
  if (!Array.isArray(list)) throw new Error(`Немає значення для списку ${key}`);
  const [shapes, sep = ''] = body.split('{{sep}}');
  const [first, rest = first] = shapes.split('{{rest}}');
  return list.map((item, i) => renderItem(i ? rest : first, item, sources)).join(sep);
}

export function renderPage(template, fields, own, sources = {}) {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const values = linkedValues(fields, own);
  // шаблон ділиться на звичайні шматки й списки: вставлене з пунктів удруге не читається
  const parts = template.split(EACH);
  let out = renderPart(parts[0]);
  for (let i = 1; i < parts.length; i += 3) out += renderList(parts[i], parts[i + 1], values, sources) + renderPart(parts[i + 2]);
  return out;

  function renderPart(part) {
  return part.replace(MARK, (all, kind, key, format) => {
    if (kind === 'v') return escapeAttr(formatRef(key, format ?? '', sources));
    if (kind === 'q') return escapeQuoted(formatRef(key, format ?? '', sources));
    if (kind === 'l') return formatRef(key, format ?? '', sources).replace(/[\r\n\u2028\u2029]+/g, ' ');
    if (kind === 'n') return formatRef(key, 'num', sources);           // лише ціле число, інакше збірка падає
    if (kind === 'm') {
      const value = sources[`m.${key}.${format}`];
      const good = format === 'h' ? Number.isInteger(value) && value > 0 : typeof value === 'string' && /^(?:[a-z0-9_-]+\/)?[a-z0-9_-]+\.webp$/.test(value);
      if (!good) throw new Error(`Немає фото для місця ${key}`);
      return String(value);
    }
    if (kind === 'o') {
      const name = sources[`og.${key}`];
      if (typeof name !== 'string' || !/^og-[a-z0-9-]+$/.test(name)) throw new Error(`Немає назви картинки ${key}`);
      return name;
    }
    const field = byKey.get(key);
    if (!field) throw new Error(`Шаблон посилається на невідоме поле ${key}`);
    if (kind === 's') {
      if (format !== 'sq' && format !== 'dq') throw new Error(`Невідомі лапки для поля ${key}`);
      return escapeScript(resolve(valueOf(values, key), sources), format);
    }
    if (kind === 't') return renderText(valueOf(values, key), field.tokens, values, sources);
    const text = resolve(valueOf(values, key), sources);
    return kind === 'a' ? escapeAttr(text) : escapeJson(text);
  });
  }
}
