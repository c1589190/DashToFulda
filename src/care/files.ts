import {
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  mkdtempSync,
  renameSync,
  openSync,
  readSync,
  closeSync,
  statSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join, dirname, basename, sep } from 'node:path';
import { digestOf } from '../storage/digest.js';
import { withFileLock } from '../storage/lock.js';
export function requireSafe(ok: unknown, code = 'INVALID_RECORD'): asserts ok {
  if (!ok) throw new Error(code);
}
export function rootOf(path: string) {
  const dir = resolve(path);
  requireSafe(realpathSync(dir) === dir && statSync(dir).isDirectory() && dirname(dir) !== dir, 'UNSAFE_ROOT');
  return dir;
}
export function file(root: string, name: string) {
  requireSafe(
    /^[\w.:-]+(?:\/[\w.:-]+)*$/.test(name) && !name.includes(':') && !name.split('/').some((x) => x === '.' || x === '..'),
    'UNSAFE_PATH',
  );
  let p = root;
  for (const part of name.split('/')) {
    p = join(p, part);
    const st = lstatSync(p, { throwIfNoEntry: false });
    requireSafe(!st?.isSymbolicLink(), 'UNSAFE_LINK');
  }
  return p;
}
export function inventory(dir: string) {
  const root = rootOf(dir);
  const entries: { name: string; size: number; hash: string }[] = [];
  const buffer = Buffer.allocUnsafe(128 * 1024);
  function walk(prefix: string) {
    for (const item of readdirSync(join(root, prefix), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const name = prefix + item.name;
      if (name === 'temporary/.registry.guard') continue;
      const p = file(root, name);
      if (item.isDirectory()) walk(name + '/');
      else {
        requireSafe(item.isFile() && statSync(p).nlink === 1, 'UNSAFE_FILE');
        const hash = createHash('sha256');
        const fd = openSync(p, 'r');
        let size = 0;
        try {
          for (;;) {
            const n = readSync(fd, buffer);
            if (!n) break;
            size += n;
            hash.update(buffer.subarray(0, n));
          }
        } finally {
          closeSync(fd);
        }
        entries.push({ name, size, hash: hash.digest('hex') });
      }
    }
  }
  walk('');
  return { entries, version: digestOf(entries) };
}
export function category(name: string) {
  return name.startsWith('temporary/')
    ? 'temporary'
    : name.startsWith('backups/')
      ? 'backup'
      : name.includes('/trials/')
        ? 'trial'
        : name.startsWith('resources/')
          ? 'resource'
          : name.includes('recon/')
            ? 'recon'
            : name.includes('history/')
              ? 'history'
              : name.includes('states/')
                ? 'snapshot'
                : name.startsWith('branches/')
                  ? 'branch'
                  : 'other';
}
export function sizes(dir: string) {
  const totals: Record<string, number> = {};
  for (const e of inventory(dir).entries) {
    const k = category(e.name);
    totals[k] = (totals[k] ?? 0) + e.size;
  }
  return totals;
}
export function publish(source: string, destination: string, build: (dir: string) => void) {
  const src = rootOf(source),
    target = resolve(destination);
  const parent = rootOf(dirname(target));
  requireSafe(target !== src && !target.startsWith(src + sep) && !existsSync(target), 'DESTINATION_CONFLICT');
  return withFileLock(
    target + '.publish.lock',
    () => {
      throw new Error('BUSY');
    },
    () => {
      const stage = mkdtempSync(join(parent, '.partial-' + basename(target) + '-'));
      build(stage);
      requireSafe(!lstatSync(target, { throwIfNoEntry: false }), 'DESTINATION_CONFLICT');
      renameSync(stage, target);
    },
  );
}
