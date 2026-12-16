"""Route framing, public terrain, and OSM land cover."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import BytesIO
from math import asinh, cos, floor, hypot, pi, radians, tan
from pathlib import Path
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

from PIL import Image

METERS_PER_DEGREE = 111195


class Frame:
    def __init__(self, points):
        west, east = min(p.lon for p in points), max(p.lon for p in points)
        south, north = min(p.lat for p in points), max(p.lat for p in points)
        self.lon, self.lat = (west + east) / 2, (south + north) / 2
        self.sx = METERS_PER_DEGREE * cos(radians(self.lat))
        if east - west >= 180 or max(abs(south), abs(north)) >= 85:
            raise ValueError('此路线跨越日期变更线或超出当前高程图块的纬度范围')
        width = (east - west) * self.sx
        depth = (north - south) * METERS_PER_DEGREE
        padding = max(320, .20 * max(width, depth))
        self.w, self.d = round(width + 2 * padding), round(depth + 2 * padding)
        step = max(10, max(self.w, self.d) / 494)
        self.nx, self.nz = max(18, round(self.w / step) + 1), max(18, round(self.d / step) + 1)
        self.bounds = (*self.geo(-self.w / 2, self.d / 2), *self.geo(self.w / 2, -self.d / 2))

    def geo(self, x, z):
        return self.lon + x / self.sx, self.lat - z / METERS_PER_DEGREE

    def xy(self, lon, lat):
        return (lon - self.lon) * self.sx, (self.lat - lat) * METERS_PER_DEGREE

    def contains(self, lon, lat):
        a, b, c, d = self.bounds
        return a <= lon <= c and b <= lat <= d


def cached_fetch(url, cache):
    path = cache / hashlib.sha256(url.encode()).hexdigest()
    if path.exists():
        return path.read_bytes()
    with urlopen(Request(url, headers={'User-Agent': 'Hike-3D-Map/1.0 (user-initiated hiking maps)'}), timeout=25) as response:
        body = response.read()
    path.write_bytes(body)
    return body


def terrain(frame, cache):
    def pixels(lon, lat):
        scale = 256 * 2 ** zoom
        return scale * (lon + 180) / 360 - .5, scale * (1 - asinh(tan(radians(lat))) / pi) / 2 - .5

    west, south, east, north = frame.bounds
    for zoom in range(15, 0, -1):
        left, top = pixels(west, north)
        right, bottom = pixels(east, south)
        xs = range(floor(left) // 256, (floor(right) + 1) // 256 + 1)
        ys = range(floor(top) // 256, (floor(bottom) + 1) // 256 + 1)
        if len(xs) * len(ys) <= 32:
            break

    def tile(key):
        x, y = key
        url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{x % (2 ** zoom)}/{y}.png'
        with Image.open(BytesIO(cached_fetch(url, cache))) as image:
            return key, image.convert('RGB').load()

    with ThreadPoolExecutor(max_workers=8) as pool:
        images = dict(pool.map(tile, [(x, y) for x in xs for y in ys]))

    def value(x, y):
        r, g, b = images[x // 256, y // 256][x % 256, y % 256]
        return r * 256 + g + b / 256 - 32768

    def sample(lon, lat):
        x, y = pixels(lon, lat)
        a, b = floor(x), floor(y)
        p, q = x - a, y - b
        return (value(a, b) * (1-p) + value(a+1, b) * p) * (1-q) + (value(a, b+1) * (1-p) + value(a+1, b+1) * p) * q

    heights = [sample(*frame.geo((i / (frame.nx - 1) - .5) * frame.w, (j / (frame.nz - 1) - .5) * frame.d))
               for j in range(frame.nz) for i in range(frame.nx)]
    return heights, sample, zoom


def category(tags, closed):
    natural, landuse, waterway = [tags.get(key) for key in ('natural', 'landuse', 'waterway')]
    if closed:
        if natural == 'water' or landuse == 'reservoir' or waterway == 'riverbank':
            return 'water'
        if natural == 'wood' or landuse == 'forest':
            return 'wood'
        if 'tea' in (landuse, tags.get('crop')) or tags.get('produce') == 'tea':
            return 'tea'
        if landuse in ('orchard', 'farmland', 'vineyard'):
            return 'farm'
        if landuse in ('grass', 'meadow', 'recreation_ground') or natural in ('grassland', 'heath', 'scrub'):
            return 'grass'
        if tags.get('building') not in (None, 'no'):
            return 'building'
    if waterway in ('stream', 'river', 'ditch', 'canal'):
        return 'stream'
    highway = tags.get('highway')
    if highway in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service', 'pedestrian', 'living_street'):
        return 'road'
    if highway in ('track', 'path', 'footway', 'steps', 'bridleway'):
        return 'path'
    return None


def rings(segments):
    pending = list(segments)
    while pending:
        line = list(pending.pop())
        while line[0] != line[-1]:
            index = next((i for i, path in enumerate(pending) if line[-1] in (path[0], path[-1])), None)
            if index is None:
                break
            path = pending.pop(index)
            line.extend((path if path[0] == line[-1] else path[::-1])[1:])
        if len(line) >= 4 and line[0] == line[-1]:
            yield line


def landcover(frame, cache, xml_path, disabled, candidates):
    if disabled:
        return [], [], '本次未加载 OpenStreetMap 地类。'
    if xml_path:
        root = ET.parse(xml_path).getroot()
    else:
        west, south, east, north = frame.bounds
        if (east-west)*(north-south) > .22:
            return [], [], '地图范围较大，本次未加载 OpenStreetMap 地类。'
        bbox = ','.join(f'{coord:.6f}' for coord in frame.bounds)
        try:
            root = ET.fromstring(cached_fetch(f'https://api.openstreetmap.org/api/0.6/map?bbox={bbox}', cache))
        except (OSError, ET.ParseError) as err:
            return [], [], f'OpenStreetMap 地类暂不可用（{type(err).__name__}）。'

    def tags(node):
        return {tag.get('k'): tag.get('v') for tag in node.findall('tag')}

    nodes = {n.get('id'): (float(n.get('lon')), float(n.get('lat'))) for n in root.findall('node')}
    ways = {w.get('id'): (tags(w), [n.get('ref') for n in w.findall('nd')]) for w in root.findall('way')}
    from near import extract
    candidates.extend(extract(frame,root,nodes,ways,tags))
    features, labels, grouped = [], [], set()

    def feature(kind, ids, name):
        if not all(ref in nodes for ref in ids):
            return
        coords = [nodes[ref] for ref in ids]
        west, south, east, north = frame.bounds
        if min(p[0] for p in coords) > east or max(p[0] for p in coords) < west or min(p[1] for p in coords) > north or max(p[1] for p in coords) < south:
            return
        features.append([kind, [[round(lon, 6), round(lat, 6)] for lon, lat in coords], name])
        if kind in ('stream', 'water') and name:
            visible = [p for p in coords if frame.contains(*p)]
            if visible:
                labels.append([name, visible[len(visible)//2], 'water'])

    for relation in root.findall('relation'):
        info = tags(relation)
        kind = category(info, True)
        if info.get('type') != 'multipolygon' or kind not in ('wood', 'water', 'grass', 'farm', 'tea'):
            continue
        outer = [m.get('ref') for m in relation.findall('member') if m.get('role') == 'outer' and m.get('type') == 'way' and m.get('ref') in ways and len(ways[m.get('ref')][1]) >= 2]
        for ids in rings([ways[ref][1] for ref in outer]):
            feature(kind, ids, info.get('name', ''))
            grouped.update(outer)
    for ref, (info, ids) in ways.items():
        if ref in grouped or len(ids) < 2:
            continue
        kind = category(info, ids[0] == ids[-1] and len(ids) >= 4)
        if kind:
            feature(kind, ids, info.get('name', ''))

    places = []
    for node in root.findall('node'):
        info = tags(node)
        coords = nodes[node.get('id')]
        if not info.get('name') or not frame.contains(*coords):
            continue
        if info.get('natural') == 'peak' or info.get('place') in ('hamlet', 'village', 'town', 'suburb'):
            places.append([info['name'], coords, 'geo'])
        elif info.get('tourism') in ('viewpoint', 'attraction') or info.get('historic') not in (None, 'no'):
            places.append([info['name'], coords, 'geo'])
    labels.extend(sorted(places, key=lambda row: hypot(*frame.xy(*row[1]))))
    unique = {}
    for row in labels:
        unique.setdefault(row[0], row)
    return features, list(unique.values())[:18], ''
