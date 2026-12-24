"""Перевірка й перекодування фото зі сховища (викликає scripts/media-build.mjs). Усе або нічого."""
import io
import json
import pathlib
import sys
import warnings

from PIL import Image

MAX_BYTES = 6 * 1024 * 1024          # ліміт сховища: більшого там бути не може
QUALITY = 90


class Bad(Exception):
    pass


def source(folder, stem):
    for ext in ('webp', 'png'):
        path = folder / f'{stem}.{ext}'
        if path.is_file() and not path.is_symlink():
            return path
    raise Bad(f'{stem}: файлу нема')


def clean(folder, job):
    """Повертає байти нової картинки, намальованої з самих пікселів: без метаданих і будь-яких приписаних хвостів."""
    path = source(folder, job['from'])
    name = job['from']
    if path.stat().st_size > MAX_BYTES:
        raise Bad(f'{name}: файл понад 6 МБ')
    try:
        with Image.open(path, formats=('PNG', 'WEBP')) as image:
            # розмір читається із заголовка: звіряємо ДО розпакування, щоб «бомба» не зайняла пам'ять
            if image.size != (job['w'], job['h']):
                raise Bad(f'{name}: потрібен розмір {job["w"]}×{job["h"]}, а тут {image.size[0]}×{image.size[1]}')
            if getattr(image, 'n_frames', 1) != 1:
                raise Bad(f'{name}: це анімація, а не фото')
            image.load()
            mode = 'RGBA' if image.has_transparency_data else 'RGB'
            pixels = image.convert(mode)
    except Bad:
        raise
    except Exception:                 # будь-яка помилка розбору чужого файлу означає одне: не беремо
        raise Bad(f'{name}: файл не читається як PNG чи WebP')
    if job['alpha'] and (mode != 'RGBA' or pixels.getchannel('A').getextrema()[0] >= 250):
        raise Bad(f'{name}: потрібен прозорий фон')
    fresh = Image.frombytes(mode, pixels.size, pixels.tobytes())
    out = io.BytesIO()
    fresh.save(out, 'WEBP', quality=QUALITY, method=6)
    return out.getvalue()


def main():
    jobs_file, folder, out = (pathlib.Path(a).resolve() for a in sys.argv[1:4])
    warnings.simplefilter('error', Image.DecompressionBombWarning)
    jobs = json.loads(jobs_file.read_text(encoding='utf-8'))
    try:
        ready = [(job['to'], clean(folder, job)) for job in jobs]       # спершу всі, потім пишемо
    except Bad as error:
        raise SystemExit(f'Фото не пройшло перевірку. {error}')
    for name, data in ready:
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    print(f'Фото перевірені й перекодовані: {len(ready)}')


if __name__ == '__main__':
    main()
