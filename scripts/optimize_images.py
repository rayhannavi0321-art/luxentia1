from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / 'assets' / 'source'
PUBLIC = ROOT / 'public'
CONVERT = {'hero-maldives.jpg', 'forest-retreat.jpg'}
MAX_EDGE = {'forest-retreat.jpg': 1800}
QUALITY = 80

for name in sorted(CONVERT):
    source = SOURCE_DIR / name
    with Image.open(source) as image:
        image = image.convert('RGB')
        max_edge = MAX_EDGE.get(source.name)
        if max_edge and max(image.size) > max_edge:
            scale = max_edge / max(image.size)
            target = (round(image.width * scale), round(image.height * scale))
            image = image.resize(target, Image.Resampling.LANCZOS)
        output = PUBLIC / source.with_suffix('.webp').name
        image.save(output, 'WEBP', quality=QUALITY, method=6)
        print(f'{source.name}: {source.stat().st_size:,} -> {output.name}: {output.stat().st_size:,} bytes ({image.width}x{image.height}, q{QUALITY})')
