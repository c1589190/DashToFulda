import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TheaterAtlas } from '../dist/src/terrain/atlas.js';
import { sha256Hex } from '../dist/src/storage/digest.js';

// 固定使用随项目发布的完整战区，避免本机残缺缓存或普通底图回退。
export function verifyAtlas(dir = 'assets/atlas') {
  const { grid, size } = new TheaterAtlas(dir).metadata;
  const { files } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  function check(name) {
    if (sha256Hex(readFileSync(join(dir, name))) !== files[name]) throw Error(`战区文件校验失败：${name}`);
  }
  for (const name of ['overview.webp', 'roads.webp', 'rivers.webp', 'index.gz']) check(name);
  for (let x = 0; x * size < grid.w; x++) for (let y = 0; y * size < grid.h; y++) {
    for (const [key, ext] of [['cell','gz'], ['vector','gz'], ['relief','webp'], ['forest','png'], ['built','png']]) {
      check(`${key}-${x}_${y}.${ext}`);
    }
  }
  return dir;
}
