"""Offline, explicit geography-only import. Never execute code from the archive."""
import ast
import gzip
import hashlib
import json
import math
import re
from collections import Counter
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path('old/unpacked/woran_精简可运行包/woran')
BOARD = ROOT / '富尔达1980_H16/地图'
ATLAS = ROOT / 'atlas1980'
CACHE = ATLAS / 'cache'
WATER = ATLAS / 'build062/water'
OUT = Path('.runtime/atlas')
W, H, SIZE = 4096, 5376, 512
files, sources = {}, {}
counts = Counter()


def read(path):
    data = path.read_bytes()
    sources[str(path.relative_to(ROOT))] = hashlib.sha256(data).hexdigest()
    return data


def load(path):
    return json.loads(read(path))


def records(name):
    text = read(BOARD / (name + '.js')).decode('utf-8-sig')
    return json.loads(text.split('=', 1)[1].strip().removesuffix(';'))


def encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()


def save(name, data):
    if name.endswith('.gz'):
        data = gzip.compress(data, compresslevel=5, mtime=0)
    (OUT / name).write_bytes(data)
    files[name] = hashlib.sha256(data).hexdigest()


def raster():
    dem, slope = [np.load(BytesIO(read(CACHE / (k + '.npy'))), allow_pickle=False)
                  for k in ('metres', 'slope')]
    assert dem.shape == slope.shape == (H, W) and dem.dtype == '<i2' and slope.dtype == '<u2'
    for y in range(0, H, SIZE):
        for x in range(0, W, SIZE):
            key = f'{x//SIZE}_{y//SIZE}'
            region = np.s_[y:y+SIZE, x:x+SIZE]
            data = [dem[region], slope[region]]
            for layer in ['forest', 'built']:
                png = read(CACHE / (layer + '1') / (key + '.png'))
                mask = np.asarray(Image.open(BytesIO(png)).getchannel('A'))
                assert mask.shape == data[0].shape
                data.append(mask)
                save(f'{layer}-{key}.png', png)
            save(f'cell-{key}.gz', b''.join(a.tobytes() for a in data))


def display():
    # Keep native relief only in view-sized blocks. Roads and rivers switch to vectors.
    for name in ('overview', 'roads', 'rivers'):
        source = Path('assets/viewer') / (name + '.webp')
        sources[str(source)] = hashlib.sha256(source.read_bytes()).hexdigest()
        with Image.open(source) as image:
            assert image.size == (W, H)
            preview = image.resize((W//2, H//2), Image.Resampling.LANCZOS)
            buffer = BytesIO()
            preview.save(buffer, 'WEBP', quality=90, lossless=name != 'overview')
            save(name + '.webp', buffer.getvalue())
            if name != 'overview':
                continue
            for y in range(0, H, SIZE):
                for x in range(0, W, SIZE):
                    block = image.crop((x, y, x+SIZE, min(y+SIZE, H)))
                    buffer = BytesIO()
                    block.save(buffer, 'WEBP', lossless=True)
                    save(f'relief-{x//SIZE}_{y//SIZE}.webp', buffer.getvalue())


def board_transform():
    coef = load(BOARD / 'affine_quad.json')

    def convert(x, y):
        basis = (1, x, y, x*x, x*y, y*y)
        return [round(sum(a*b for a, b in zip(coef[k], basis, strict=True)), 7) for k in ('lon', 'lat')]
    return convert


def catalogue(convert):
    sites = []
    for item in load(BOARD / 'bridge_catalogue.json')['items']:
        assert item['origin'] == 'inferred'
        sites.append(dict(kind='bridge', **{k: item[k] for k in ('id', 'point', 'origin', 'roadIds', 'river', 'grade')}))
    for kind in ['airbase', 'depot']:
        for item in records(kind + 's'):
            x, y = item['x'], item['y']
            sites.append(dict(kind=kind, id=item['id'], name=item['name'], origin='scenario',
                              point=convert(x, y) if x or y else None, mapped=item.get('map', True)))
    assert len({s['id'] for s in sites}) == len(sites)
    counts.update(s['kind'] for s in sites)
    tree = ast.parse(read(ATLAS / 'places.py'))
    places = {name: [lon, lat, rank] for name, _, lon, lat, rank in ast.literal_eval(tree.body[0].value)}
    for city in records('city_points'):
        places.setdefault(city['name'], [*convert(city['x'], city['y']), 3])
    counts['town'] = len(places)
    return sites, [[name, *point] for name, point in places.items()]


def project(point):
    lon, lat = point[:2]
    return (round(131072*(lon+180)/360-263*256, 2),
            round(65536*(1-math.asinh(math.tan(math.radians(lat)))/math.pi)-160*256, 2))


def railways(convert):
    data = load(BOARD / 'rail_paths.json')
    for path in data['paths']:
        # Project the cubic control points too, preserving the original SVG commands.
        tokens = re.findall(r'[MLC]|-?\d+(?:\.\d+)?', path['d'])
        points, commands = [], []
        it = iter(tokens)
        for token in it:
            if token in ('M', 'L', 'C'):
                commands.append(token)
            else:
                p = project(convert(float(token)*4000/data['img_w'], float(next(it))*5334/data['img_h']))
                points.append(p)
                commands.append('%s,%s' % p)
        yield points, ' '.join(commands)


def vectors(convert):
    tiles = {(x, y): [] for x in range(8) for y in range(11)}
    overview = []

    def add(kind, points, path, attrs=None):
        counts[kind] += 1
        row = [kind, counts[kind], path, attrs]
        if kind in ('frontier', 'lake', 'sea', 'west1980', 'east1980'):
            overview.append(row)
            return
        xs, ys = zip(*points)
        for i in range(max(0, math.floor(min(xs)/SIZE)), min(8, math.floor(max(xs)/SIZE)+1)):
            for j in range(max(0, math.floor(min(ys)/SIZE)), min(11, math.floor(max(ys)/SIZE)+1)):
                tiles[i, j].append(row)

    for file in [BOARD / 'roads-1980.json', WATER / 'water.geojson', WATER / 'water_polygons.geojson',
                 CACHE / 'germany1980.geojson', CACHE / 'frontier.geojson']:
        for feature in load(file)['features']:
            geo, p = feature['geometry'], feature['properties']
            kind = p['kind']
            attrs = {k: p[k] for k in ('fid', 'id', 'confidence', 'inferred', 'order', 'name', 'names') if k in p}
            polygon = 'Polygon' in geo['type']
            coords = geo['coordinates']
            for part in coords if geo['type'].startswith('Multi') else [coords]:
                points, paths = [], []
                for ring in part if polygon else [part]:
                    line = list(map(project, ring))
                    points.extend(line)
                    paths.append('M'+' '.join('%s,%s' % pt for pt in line)+('Z' if polygon else ''))
                add(kind, points, ''.join(paths), attrs)
    for points, path in railways(convert):
        add('rail', points, path)
    for (x, y), rows in tiles.items():
        save(f'vector-{x}_{y}.gz', encode(rows))
    return overview


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    grid = load(CACHE / 'grid.json')
    assert [grid[k] for k in ('z', 'x', 'y', 'w', 'h')] == [9, 263, 160, W, H]
    display()
    raster()
    convert = board_transform()
    sites, towns = catalogue(convert)
    save('index.gz', encode(dict(sites=sites, towns=towns, overview=vectors(convert))))
    manifest = dict(version=1, grid=grid, size=SIZE, counts=counts, files=files, sources=sources,
                    attribution=json.loads(Path('scripts/atlas-sources.json').read_text(encoding='utf8')))
    (OUT / 'manifest.json').write_bytes(encode(manifest))
    print(counts)
