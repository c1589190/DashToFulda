"""Build offline overview from Natural Earth 10m admin-0 and the local atlas cache."""
import json, math, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

root = next(Path('old/unpacked').glob('*/woran'))
cache = root/'atlas1980/cache'
out = Path('assets/viewer')
grid = json.loads((cache/'grid.json').read_text())
features = json.loads(Path(sys.argv[1]).read_text())['features']
country = next(f for f in features if f['properties']['ADM0_A3']=='DEU')
(out/'germany.json').write_text(json.dumps(country['geometry'],separators=(',',':')))

def project(point):
    lon,lat = point[:2]
    y = math.asinh(math.tan(math.radians(lat)))/math.pi
    return ((lon+180)/360*131072-grid['x']*256,(1-y)*65536-grid['y']*256)

# The original terrain is retained outside Git. Render at half resolution.
z = np.load(cache/'metres.npy').astype('f')[::2,::2]
dy,dx = np.gradient(z)
colors = np.array([[150,181,152],[193,207,162],[221,219,181],[199,177,141],[241,233,217]])
rgb = np.stack([np.interp(z,[0,150,400,650,900],channel) for channel in colors.T],axis=2)
rgb += np.clip((dy+dx)*0.45,-43,33)[:,:,None]
image = Image.fromarray(rgb.clip(0,255).astype('uint8'))
mask = Image.new('L',image.size)
for feature in features:
    geo=feature['geometry']
    for poly in geo['coordinates'] if geo['type']=='MultiPolygon' else [geo['coordinates']]:
        if not any(3 < p[0] < 19 and 45 < p[1] < 57 for p in poly[0]): continue
        for i,ring in enumerate(poly):
            ImageDraw.Draw(mask).polygon([(x/2,y/2) for x,y in map(project,ring)],fill=255 if not i else 0)
ImageDraw.Draw(image).bitmap((0,0),Image.eval(mask,lambda i:255-i),fill='#93baca')
image.resize((1024,1344)).save(out/'overview.webp',quality=86)
for layer,path in [('rivers',root/'atlas1980/build062/water/water.geojson'),('roads',next(root.glob('富*/地图/roads-1980.json')))]:
    im=Image.new('RGBA',image.size)
    for f in json.loads(path.read_text())['features']:
        p=f['properties']
        if f['geometry']['type']!='LineString': continue
        if layer=='rivers' and p.get('order',0)<4: continue
        if layer=='roads' and p['kind']=='other': continue
        color='#3484a7' if layer=='rivers' else '#c97b39' if p['kind']=='motorway' else '#faf2d0'
        ImageDraw.Draw(im).line([(x/2,y/2) for x,y in map(project,f['geometry']['coordinates'])],fill=color,width=2)
    im.resize((1024,1344)).save(out/f'{layer}.webp',quality=86)
