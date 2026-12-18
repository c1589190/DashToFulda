import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { TheaterAtlas } from '../src/terrain/atlas.js';
import { sha256Hex } from '../src/storage/digest.js';
import { listenViewerServer } from '../src/viewer/index.js';
import { makeTempDir } from './helpers.js';

function fixture() {
  const dir = makeTempDir('test-atlas');
  const files: Record<string, string> = {};
  for (const [x, y] of [[0, 0], [1, 0], [7, 10]] as const) {
    const count = y === 10 ? 512 * 256 : 512 * 512;
    const data = Buffer.alloc(count * 6);
    data.writeInt16LE(-32768, 2);
    data.writeUInt16LE(65535, 2 * count + 4);
    for (const i of [0, 511, count-1]) {
      data.writeInt16LE(-20 + x, i * 2);
      data.writeUInt16LE(312 + y, (count + i) * 2);
      data[4 * count + i] = 116;
      data[5 * count + i] = 94;
    }
    const name = `cell-${x}_${y}.gz`, encoded = gzipSync(data);
    files[name] = sha256Hex(encoded);
    writeFileSync(join(dir, name), encoded);
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    version: 1, grid: {z:9, x:263, y:160, w:4096, h:5376}, size:512, files,
  }));
  return dir;
}

test('战区像元跨块、负高程、半高尾块及缺测', async () => {
  const dir = fixture();
  const atlas = new TheaterAtlas(dir);
  for (const [col, row] of [[0,0],[511,0],[512,0],[4095,5375]] as const) {
    const point = await atlas.queryPixel(col, row);
    assert.ok(point.ok);
    assert.equal(point.elevationMeters, Math.floor(col / 512) - 20);
    assert.equal(point.slopeDegrees, (312 + Math.floor(row / 512)) / 100);
    assert.ok(point.forest);
    assert.equal(point.builtIntensity, 94);
    assert.deepEqual(await atlas.queryLonLat(point.lon, point.lat), point);
  }
  for (const col of [1,2]) assert.equal((await atlas.queryPixel(col, 0)).errorCode, 'NO_DATA');
  assert.equal((await atlas.queryPixel(4096, 0)).errorCode, 'OUT_OF_BOUNDS');
  assert.equal((await atlas.queryPixel(0, 5376)).errorCode, 'OUT_OF_BOUNDS');
  assert.equal((await atlas.queryPixel(1.2, 0)).errorCode, 'INVALID_COORDINATE');
  assert.equal((await atlas.queryLonLat(10, 230)).errorCode, 'INVALID_COORDINATE');
  assert.equal((await atlas.queryPixel(1024, 1024)).errorCode, 'BLOCK_UNAVAILABLE');
  writeFileSync(join(dir, 'cell-0_0.gz'), 'bad');
  assert.equal((await new TheaterAtlas(dir).queryPixel(0,0)).errorCode, 'BLOCK_UNAVAILABLE');
});

test('战区 HTTP 严格分离公开块、数值及错误', async () => {
  const atlasDir = fixture();
  const server = await listenViewerServer({ atlasDir, saveDir: makeTempDir('atlas-http'), port: 0 });
  try {
    for (const [suffix, status] of [
      ['',200], ['/point?col=0&row=0',200], ['/point?col=1&row=1&lon=10&lat=50',400],
      ['/point?lon=nan&lat=0',400], ['/point?col=&row=1',400], ['/point?col=2048&row=512',503],
      ['/cell-0_0.gz',404], ['/manifest.json',404], ['/vector-0_0.gz',503],
    ] as const) {
      const response = await fetch(`${server.url}api/atlas${suffix}`);
      assert.equal(response.status, status, suffix);
    }
  } finally { await server.close(); }
});

const pack = resolve('.runtime/atlas');
test('本地全包逐块复查四角及样例核验点', { skip: !existsSync(join(pack, 'manifest.json')) }, async () => {
  const atlas = new TheaterAtlas(pack);
  for (let row=0; row<5376; row+=512) for (let col=0; col<4096; col+=512) {
    for (const x of [col, col+511]) for (const y of [row, Math.min(row+511, 5375)]) {
      const p = await atlas.queryPixel(x, y);
      assert.ok(p.ok);
      assert.deepEqual(await atlas.queryLonLat(p.lon, p.lat), p);
    }
  }
  const sample = JSON.parse(readFileSync('assets/terrain/metadata.json', 'utf8'));
  for (const v of sample.verifyPoints) {
    const p = await atlas.queryLonLat(v.lon, v.lat);
    assert.ok(p.ok);
    assert.equal(p.elevationMeters, v.elevationMeters);
    assert.equal(p.slopeHundredthsDegree, v.slopeHundredthsDegree);
  }
  const index = await atlas.asset('index.gz');
  assert.ok(index);
  assert.equal(atlas.metadata.counts.bridge, 1079);
  assert.equal(atlas.metadata.counts.airbase, 92);
});
