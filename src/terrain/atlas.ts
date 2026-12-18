import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { sha256Hex } from '../storage/digest.js';
import { lonLatToFullPixel } from './georef.js';

const unpack = promisify(gunzip);
const size = 512;
interface Manifest {
  version: number;
  grid: { z: number; x: number; y: number; w: number; h: number };
  size: number;
  counts: Record<string, number>;
  files: Record<string, string>;
  attribution: Record<string, string[]>;
}

export class TheaterAtlas {
  private readonly manifest: Manifest;
  private readonly cells = new Map<string, Promise<Buffer>>();

  constructor(private readonly dir: string) {
    this.manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    const { version, grid: g, size: block } = this.manifest;
    if (version !== 1 || block !== size || g.z !== 9 || g.x !== 263 || g.y !== 160 || g.w !== 4096 || g.h !== 5376)
      throw Error('ATLAS_GRID_MISMATCH');
  }

  get metadata() {
    const { version, grid, counts, attribution } = this.manifest;
    return { version, grid, size, counts, attribution };
  }

  async asset(name: string) {
    if (!/^(index\.gz|vector-\d+_\d+\.gz|(?:forest|built)-\d+_\d+\.png|(?:relief-\d+_\d+|overview|roads|rivers)\.webp)$/.test(name))
      return undefined;
    return this.checked(name);
  }

  private async checked(name: string) {
    const hash = this.manifest.files[name];
    if (!hash) throw Error('ATLAS_BLOCK_MISSING');
    const data = await readFile(join(this.dir, name));
    if (sha256Hex(data) !== hash) throw Error('ATLAS_CHECKSUM');
    return data;
  }

  private cell(key: string) {
    let value = this.cells.get(key);
    if (!value) {
      value = this.checked(key).then(data => unpack(data, { maxOutputLength: size * size * 6 }));
      value.catch(() => {
        if (this.cells.get(key) === value) this.cells.delete(key);
      });
    }
    this.cells.delete(key);
    this.cells.set(key, value);
    if (this.cells.size > 8) this.cells.delete(this.cells.keys().next().value!);
    return value;
  }

  async queryLonLat(lon: number, lat: number) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90)
      return { ok: false, errorCode: 'INVALID_COORDINATE' } as const;
    const g = this.manifest.grid;
    const { fullX, fullY } = lonLatToFullPixel(g.z, lon, lat);
    return this.queryPixel(fullX - g.x * 256, fullY - g.y * 256);
  }

  async queryPixel(col: number, row: number) {
    const g = this.manifest.grid;
    if (!Number.isInteger(col) || !Number.isInteger(row))
      return { ok: false, errorCode: 'INVALID_COORDINATE' } as const;
    if (col < 0 || col >= g.w || row < 0 || row >= g.h)
      return { ok: false, errorCode: 'OUT_OF_BOUNDS' } as const;
    const x = Math.floor(col / size), y = Math.floor(row / size);
    const n = size * Math.min(size, g.h - y * size);
    const i = row % size * size + col % size;
    const block = await this.cell(`cell-${x}_${y}.gz`).catch(() => undefined);
    if (!block || block.length !== 6 * n) return { ok: false, errorCode: 'BLOCK_UNAVAILABLE' } as const;
    const elevationMeters = block.readInt16LE(2 * i);
    const slopeHundredthsDegree = block.readUInt16LE(2 * (n + i));
    if (elevationMeters === -32768 || slopeHundredthsDegree === 65535)
      return { ok: false, errorCode: 'NO_DATA' } as const;
    const world = 256 * 2 ** g.z;
    return {
      ok: true, col, row,
      lon: (g.x * 256 + col + 0.5) / world * 360 - 180,
      lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (g.y * 256 + row + 0.5) / world))) * 180 / Math.PI,
      elevationMeters, slopeHundredthsDegree, slopeDegrees: slopeHundredthsDegree / 100,
      forest: block[4 * n + i] !== 0, builtIntensity: block[5 * n + i]!,
    } as const;
  }
}
