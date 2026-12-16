"""Read-only checks for a migrated installation. Run with the map interpreter."""
import sys
import shutil
from pathlib import Path
from importlib.util import find_spec

root = Path(__file__).resolve().parents[1]
required = []
def check(label, ok, mandatory=False):
    print(('[OK] ' if ok else '[MISSING] ') + label)
    if not ok and mandatory:
        required.append(label)

check('Python >= 3.9', sys.version_info >= (3,9), True)
try:
    from PIL import Image, features
    check('Pillow with WebP and Resampling', features.check('webp') and hasattr(Image,'Resampling'), True)
except ImportError:
    check('Pillow',False,True)
try:
    from zoneinfo import ZoneInfo
    ZoneInfo('Asia/Shanghai')
    check('IANA timezone data', True, True)
except (ImportError, KeyError):
    check('IANA timezone data (pip install tzdata)',False,True)
for item in ('SKILL.md','references/install.md','references/build.md','scripts/build_hike.py',
             'scripts/near.py','scripts/route.py','scripts/media.py','scripts/geography.py',
             'assets/near.js','assets/map.js','assets/shell.html','assets/three.min.js',
             'assets/d3-array.min.js','assets/d3-geo.min.js','assets/three-license.txt',
             'assets/geo-license.txt','assets/array-license.txt'):
    if not (root/item).is_file():
        check(item,False,True)
check('HEIC/HEIF only: pillow-heif',find_spec('pillow_heif') is not None)
for command in ('ffmpeg','ffprobe'):
    check('Video only: '+command,bool(shutil.which(command)))
print('Core checks failed' if required else 'Core checks passed. Network and GPU not tested.')
sys.exit(bool(required))
