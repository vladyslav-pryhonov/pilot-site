"""Малює картинки для соцмереж (1200x630): HTML -> Edge/Chrome без вікна -> обрізка -> JPEG (spec/SPEC-render.md §12).

Запускає scripts/og-build.mjs: python -I -X utf8 scripts/og.py <jobs.json> <тека сайту> <куди писати> [--html-only]
Значень тут немає: готові рядки приходять у jobs.json. Тека сайту дає лише шрифти, лого й фото (читається).
Своє головне фото для обкладинки: шлях у полі photo завдання (перевіряється Pillow до малювання).
Вигляд сторінок той самий, що в 02-site/dev/tools/og.py; обкладинка відтворена з теперішньої og-cover-2.jpg.
"""
import html
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

BROWSERS = [
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge',
]

# Сторінка відкрита як файл: без мережі, зі скриптів лише власна перевірка «чи все вмістилось».
CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src file: data:; font-src file:; script-src 'nonce-og'"

LATIN = ('U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,'
         'U+2212,U+2215,U+FEFF,U+FFFD')
CYRILLIC = 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'

HEX = ("url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='168' height='291' viewBox='0 0 168 291'%3E"
       "%3Cpath d='M84 0L168 48.5V145.5L84 194L0 145.5V48.5L84 0M84 194V291' fill='none' stroke='%2302B16E' "
       "stroke-opacity='.45' stroke-width='1.8'/%3E%3C/svg%3E\") 0 0/112px 194px")


def face(family, weight, file, ranges=''):
    extra = ';unicode-range:' + ranges if ranges else ''
    return '@font-face{font-family:%s;font-weight:%s;src:url("@F@/fonts/%s") format("woff2")%s}\n' % (family, weight, file, extra)


BASE_CSS = (face('Onest', '400 800', 'onest-400-cyrillic.woff2', CYRILLIC)
            + face('Onest', '400 800', 'onest-400-latin.woff2', LATIN)
            + '*{box-sizing:border-box;margin:0}\n'
            + 'html,body{width:1200px;height:630px;overflow:hidden;position:relative;background:#00291B;color:#EAF2EC;font-family:Onest,sans-serif}\n')

PAGE_CSS = face('JB', '400 600', 'jetbrainsmono-400-latin.woff2') + '''
.bg{position:absolute;inset:0;background:radial-gradient(55% 80% at 85% 35%,rgba(2,177,110,.30),transparent 70%),#00291B}
.lat{position:absolute;inset:0;opacity:.9;-webkit-mask-image:radial-gradient(60% 90% at 85% 35%,#000,transparent 80%);background:@HEX@}
.wrap{position:absolute;inset:0;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between}
img{height:56px;width:auto;align-self:flex-start}
h1{font-size:76px;line-height:1.06;font-weight:700;letter-spacing:-.025em;max-width:980px}
h1 em{font-style:normal;color:#02B16E}
.row{display:flex;align-items:center;justify-content:space-between;gap:32px}
.sub{font-size:30px;color:#B7C9BD;max-width:700px;line-height:1.3}
.price{font-family:JB,monospace;font-weight:500;font-size:60px;color:#FF8330;line-height:1;white-space:nowrap}
.url{font-size:26px;color:#8EAA9B;margin-top:14px;font-weight:500}
'''

PAGE_BODY = '''<div class="bg"></div><div class="lat"></div><div class="wrap">
<img src="@F@/img/logo.svg" alt="">
<div><h1>%(l1)s <em>%(l2)s</em></h1><div class="url">%(domain)s</div></div>
<div class="row"><div class="sub">%(sub)s</div><div class="price">%(price)s</div></div>
</div>'''

# Довша сума чи строк: спершу трохи зменшуємо шрифт (з теперішніми значеннями нічого не змінюється),
# а якщо й тоді не вміщається, картинку не малюємо.
PAGE_FIT = '''
const shrink = (el, min, over) => { let size = parseFloat(getComputedStyle(el).fontSize); while (over() && size > min) el.style.fontSize = --size + 'px'; };
const lines = (el) => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
const box = (s) => document.querySelector(s).getBoundingClientRect();
const h1 = document.querySelector('h1'), sub = document.querySelector('.sub'), price = document.querySelector('.price');
const tall = (el) => () => lines(el) > 2 || el.scrollWidth > el.clientWidth;
const wide = () => box('.price').right > 1129;
shrink(price, 44, wide);
shrink(h1, 60, tall(h1));
shrink(sub, 24, tall(sub));
if (tall(h1)()) bad.push('заголовок не вміщається у два рядки');
if (tall(sub)()) bad.push('підпис не вміщається у два рядки');
if (wide()) bad.push('ціна виходить за край');
if (box('.url').bottom > box('.row').top - 8) bad.push('блоки налазять один на одного');
'''

COVER_CSS = (face('JB', '400 600', 'jetbrainsmono-400-cyrillic.woff2', CYRILLIC)
             + face('JB', '400 600', 'jetbrainsmono-400-latin.woff2', LATIN)) + '''
.bg{position:absolute;inset:0;background:radial-gradient(34% 75% at 84% 40%,rgba(2,177,110,.42),transparent 75%),#00291B}
.lat{position:absolute;inset:0;opacity:.55;-webkit-mask-image:radial-gradient(90% 120% at 70% 40%,#000 30%,transparent 90%);background:@HEX@}
.photo{position:absolute;left:824px;top:31px;width:386px;filter:drop-shadow(0 0 26px rgba(2,177,110,.55))}
.line{position:absolute;left:72px;white-space:nowrap}
.kicker{top:63px;font-size:22px;line-height:28px;font-weight:700;letter-spacing:.121em;text-transform:uppercase;color:#02B16E}
h1{position:absolute;left:72px;top:119px;font-size:76px;line-height:81px;font-weight:700;letter-spacing:-.02em}
h1 span{display:block;white-space:nowrap}
h1 em{font-style:normal;color:#02B16E}
.sub{top:390px;font-size:28.3px;line-height:36px;color:#B7C9BD}
.row{position:absolute;left:72px;top:519px;display:flex;align-items:center;gap:14px;white-space:nowrap}
.chip{height:51px;padding:1px;background:#14543D;clip-path:polygon(9px 0,calc(100% - 9px) 0,100% 9px,100% calc(100% - 9px),calc(100% - 9px) 100%,9px 100%,0 calc(100% - 9px),0 9px)}
.chip span{display:block;height:49px;padding:0 20px;font:500 22px/49px JB,monospace;background:#08392A;clip-path:polygon(8.5px 0,calc(100% - 8.5px) 0,100% 8.5px,100% calc(100% - 8.5px),calc(100% - 8.5px) 100%,8.5px 100%,0 calc(100% - 8.5px),0 8.5px)}
.row img{width:148px;height:auto;margin-left:6px;position:relative;top:3px}
'''

COVER_BODY = '''<div class="bg"></div><div class="lat"></div>
<img class="photo" src="@PHOTO@" alt="">
<div class="line kicker">%(kicker)s</div>
<h1><span>%(l1)s</span><span><em>%(l2)s</em></span><span>%(l3)s</span></h1>
<div class="line sub">%(sub)s</div>
<div class="row">%(chips)s<img src="@F@/img/logo.svg" alt=""></div>'''

# праворуч від 822px починається фото
COVER_FIT = '''
const row = document.querySelector('.row');
for (let size = 21; size >= 17 && row.getBoundingClientRect().right > 822; size--) {
  for (const chip of row.querySelectorAll('.chip span')) { chip.style.fontSize = size + 'px'; chip.style.padding = '0 ' + (size - 6) + 'px'; }
}
for (const el of document.querySelectorAll('.kicker, h1 span, .sub, .row')) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const right = el.classList.contains('row') ? el.getBoundingClientRect().right : range.getBoundingClientRect().right;
  if (right > 822) bad.push('напис заходить на фото: ' + [...(el.children.length ? el.children : [el])].map((c) => c.textContent.trim()).filter(Boolean).join(', '));
}
'''


def page_html(job, assets):
    """Готовий HTML однієї картинки. Кожен рядок із jobs.json екранується; більше нічого ззовні сюди не потрапляє."""
    esc = lambda s: html.escape(str(s), quote=True).replace('від $', 'від\u00a0$')
    text = job['text']
    photo = ''
    if job['kind'] == 'cover':
        if job.get('photo'):
            photo = pathlib.Path(job['photo']).as_uri()
        else:
            # звичне фото обкладинки лежить у теці сайту; його назва це дані (og.json), а не довільний шлях
            if not re.fullmatch(r'img/[a-z0-9-]+\.(webp|png)', job['image']):
                raise ValueError('недобра назва фото обкладинки: %r' % job['image'])
            photo = assets + '/' + job['image']
        values = {k: esc(text[k]) for k in ('kicker', 'l1', 'l2', 'l3', 'sub')}
        values['chips'] = ''.join('<div class="chip"><span>%s</span></div>' % esc(c) for c in text['chips'])
        css, body, fit = COVER_CSS, COVER_BODY, COVER_FIT
    elif job['kind'] == 'page':
        values = {k: esc(text[k]) for k in ('l1', 'l2', 'price', 'sub')}
        values['domain'] = esc(job['domain'])
        css, body, fit = PAGE_CSS, PAGE_BODY, PAGE_FIT
    else:
        raise ValueError('невідомий вид картинки: %r' % job['kind'])
    # один прохід по шаблону: підставлене вдруге не читається. Тож «@F@» у написі лишається написом,
    # а «%D0…» з адреси теки з кирилицею не плутається з міткою значення
    known = {'@F@': assets, '@HEX@': HEX, '@PHOTO@': photo}
    fill = lambda s: re.sub(r'@F@|@HEX@|@PHOTO@|%\((\w+)\)s', lambda m: values[m[1]] if m[1] else known[m[0]], s)
    return ('<!doctype html><html><head><meta charset="utf-8">'
            '<meta http-equiv="Content-Security-Policy" content="%s"><style>%s</style></head><body>%s'
            "<script nonce=\"og\">addEventListener('load', () => Promise.allSettled([...document.fonts].map((f) => f.load())).then((fonts) => {"
            "const bad = []; if (fonts.some((f) => f.status !== 'fulfilled')) bad.push('не завантажився шрифт із теки сайту');"
            "for (const img of document.images) if (!img.naturalWidth) bad.push('не завантажилось ' + img.src.split('/').pop());%s"
            "document.body.setAttribute('data-fit', bad.join('; ') || 'ok'); }));</script></body></html>"
            ) % (CSP, fill(BASE_CSS + css), fill(body), fit)


def browser():
    for path in [os.environ.get('OG_BROWSER')] + BROWSERS:
        if path and (found := shutil.which(path)):
            return found
    raise SystemExit('Не знайдено Edge чи Chrome: вкажіть шлях у OG_BROWSER')


def run(exe, tmp, args, url):
    command = [exe, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run',
               '--window-size=1200,760', '--virtual-time-budget=4000', '--user-data-dir=%s' % (tmp / 'profile'), *args, url]
    return subprocess.run(command, capture_output=True, timeout=120).stdout.decode('utf-8', 'replace')


def draw(exe, tmp, job, assets, out):
    name = job['file']
    page = tmp / (name + '.html')
    page.write_text(page_html(job, assets), encoding='utf-8')
    fit = re.search(r'<body[^>]*\sdata-fit="([^"]*)"', run(exe, tmp, ['--dump-dom'], page.as_uri()))
    if not fit:
        raise SystemExit('%s: не вдалося перевірити, чи все вмістилось' % name)
    if fit.group(1) != 'ok':
        raise SystemExit('%s: %s' % (name, html.unescape(fit.group(1))))
    png = tmp / (name + '.png')
    run(exe, tmp, ['--screenshot=%s' % png], page.as_uri())
    for _ in range(40):
        if png.exists() and png.stat().st_size > 1000:
            time.sleep(1)
            break
        time.sleep(1)
    from PIL import Image
    image = Image.open(png).convert('RGB').crop((0, 0, 1200, 630))
    target = out / (name + '.jpg')
    image.save(target, 'JPEG', quality=88 if job['kind'] == 'cover' else 84, optimize=True, progressive=True)
    print(target.name, target.stat().st_size // 1024, 'KB', flush=True)


def check_photo(job):
    """Своє фото для обкладинки: справжня картинка потрібного розміру з прозорим фоном, інакше нічого не малюємо."""
    from PIL import Image
    try:
        with Image.open(job['photo'], formats=('PNG', 'WEBP')) as image:
            size = image.size
            if list(size) != job['size']:
                raise SystemExit('Фото для обкладинки: потрібен розмір %d×%d, а тут %d×%d' % (*job['size'], *size))
            alpha = image.convert('RGBA').getchannel('A').getextrema()
    except (OSError, ValueError, Image.DecompressionBombError):
        raise SystemExit('Фото для обкладинки: файл не читається')
    if alpha[0] >= 250:
        raise SystemExit('Фото для обкладинки: потрібен прозорий фон')


def main():
    jobs_file, site, out = (pathlib.Path(a).resolve() for a in sys.argv[1:4])
    jobs = json.loads(jobs_file.read_text(encoding='utf-8'))
    for job in jobs:
        if not re.fullmatch(r'og-[a-z0-9-]+', job['file']):
            raise SystemExit('недобра назва файлу: %r' % job['file'])
    if '--html-only' in sys.argv:          # для тесту: що саме побачить браузер
        for job in jobs:
            (out / (job['file'] + '.html')).write_text(page_html(job, site.as_uri()), encoding='utf-8')
        return
    for job in jobs:
        if job.get('photo'):
            check_photo(job)
    exe = browser()
    with tempfile.TemporaryDirectory(prefix='og_', ignore_cleanup_errors=True) as tmp:
        for job in jobs:
            draw(exe, pathlib.Path(tmp), job, site.as_uri(), out)


if __name__ == '__main__':
    main()
