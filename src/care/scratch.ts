import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync, readdirSync, rmSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic, readJsonFile } from '../storage/io.js';
import { withFileLock } from '../storage/lock.js';
import { readCurrentPointer } from '../storage/campaign-store.js';
import { digestOf } from '../storage/digest.js';
import { rootOf, requireSafe, file, inventory, sizes } from './files.js';
import { inspect } from './inspect.js';
interface Lease {
  purpose: 'trial' | 'recon';
  name: string;
  campaignId: string;
  pid: number;
  host: string;
  created: number;
  inode: number;
  closed?: number;
}
function ownerState(lease: Lease) {
  if (lease.closed) return 'closed';
  if (lease.host !== hostname()) return 'unknown';
  try {
    process.kill(lease.pid, 0);
    return 'active';
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ESRCH' ? 'interrupted' : 'unknown';
  }
}
function locked<T>(root: string, fn: () => T) {
  rootOf(root);
  return withFileLock(
    file(root, 'temporary/.registry.guard'),
    () => {
      throw new Error('BUSY');
    },
    fn,
  );
}
export function createScratch(root: string, purpose: Lease['purpose']) {
  return locked(root, () => {
    const campaignId = readCurrentPointer(root).campaignId;
    const name = 'scratch-' + randomUUID(),
      dir = file(root, 'temporary/' + name);
    mkdirSync(dir, { mode: 0o700 });
    const lease: Lease = {
      purpose,
      campaignId,
      name,
      pid: process.pid,
      host: hostname(),
      created: Date.now(),
      inode: statSync(dir).ino,
    };
    const path = dir + '.json';
    writeJsonAtomic(path, lease);
    return {
      dir,
      name,
      close: () =>
        locked(root, () => {
          requireSafe(existsSync(dir));
          writeJsonAtomic(path, { ...lease, closed: Date.now() });
        }),
    };
  });
}
function preview(root: string, name: string) {
  requireSafe(/^scratch-[\da-f-]{36}$/.test(name), 'NOT_MANAGED');
  const dir = file(root, 'temporary/' + name);
  const lease = readJsonFile<Lease>(dir + '.json');
  const state = ownerState(lease);
  requireSafe(
    lease.name === name && ['trial', 'recon'].includes(lease.purpose) && lease.inode === statSync(dir).ino,
    'NOT_MANAGED',
  );
  const report = inspect(root);
  const contents = inventory(dir);
  const referenced = [...report.references].some((v) => v.includes(name));
  const protectedData = contents.entries.some((e) =>
    /(^|\/)(current\.json|timeline|work|history|audit|backups?|branches|receipts|resources|.*\.lock)(\/|$)/i.test(e.name),
  );
  const allowed =
    state === 'closed' && !report.blocked && !protectedData && !referenced && report.campaignId === lease.campaignId;
  return {
    lease,
    state,
    allowed,
    bytes: contents.entries.reduce((n, e) => n + e.size, 0),
    contentsVersion: contents.version,
    confirmation: allowed ? digestOf([report.version, lease, contents.version]) : null,
  };
}
export function space(root: string) {
  const totals = sizes(root);
  const dir = file(root, 'temporary');
  return {
    sizes: totals,
    directories: existsSync(dir)
      ? readdirSync(dir)
          .filter((n) => /^scratch-[\da-f-]{36}$/.test(n))
          .map((n) => preview(root, n))
      : [],
  };
}
export function clean(root: string, name: string, confirmation?: string) {
  return locked(root, () => {
    const p = preview(root, name);
    requireSafe(p.allowed && p.confirmation && p.confirmation === confirmation, 'STALE_OR_PROTECTED');
    const dir = file(root, 'temporary/' + name),
      retired = file(root, 'temporary/retired-' + randomUUID());
    renameSync(dir, retired);
    requireSafe(statSync(retired).ino === p.lease.inode);
    requireSafe(inventory(retired).version === p.contentsVersion, 'STALE_OR_PROTECTED');
    rmSync(retired, { recursive: true });
    return { removedBytes: p.bytes };
  });
}
