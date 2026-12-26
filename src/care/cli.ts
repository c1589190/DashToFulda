import { resolve, dirname, sep } from 'node:path';
import { writeFileSync } from 'node:fs';
import { inspect } from './inspect.js';
import { migrate } from './copy.js';
import { handoff, restore, type Scope } from './handoff.js';
import { clean, space, createScratch } from './scratch.js';
import { requireSafe, rootOf } from './files.js';
import { readStartup } from '../config/startup.js';

async function run() {
  const [op, source, a, b, c, target, approval] = process.argv.slice(2);
  requireSafe(source, 'SOURCE_REQUIRED');
  const root = resolve(source);
  if (op === 'check') {
    const { references, ...r } = inspect(root);
    if (r.blocked) process.exitCode = 2;
    return r;
  }
  if (op === 'space') return space(root);
  if (op === 'scratch') {
    requireSafe(a === 'trial' || a === 'recon', 'PURPOSE_REQUIRED');
    const lease = createScratch(root, a);
    lease.close();
    return { dir: lease.dir };
  }
  if (op === 'clean') {
    requireSafe(a && b, 'CONFIRMATION_REQUIRED');
    return clean(root, a, b);
  }
  if (op === 'migrate') {
    requireSafe(a, 'TARGET_REQUIRED');
    migrate(root, a);
    return { migrated: true };
  }
  if (op === 'restore') {
    requireSafe(a && b && c, 'TARGET_RECEIPT_KEYFILE_REQUIRED');
    const key = resolve(c);
    rootOf(dirname(key));
    requireSafe(!key.startsWith(root + sep), 'UNSAFE_KEY_PATH');
    const host = restore(root, a, b, (value) => writeFileSync(key, value, { flag: 'wx', mode: 0o600 }));
    return { participant: host.id };
  }
  if (op === 'export') {
    requireSafe(a && b && c, 'SCOPE_REQUIRED');
    const scope = { kind: a, recipient: b, ...(a === 'seat' ? { seat: c } : a === 'public' ? { reportId: c } : {}) } as Scope;
    requireSafe(Boolean(target) === Boolean(approval), 'CONFIRMATION_REQUIRED');
    return handoff(
      root,
      process.env.DASHTOFULDA_HOST_TOKEN ?? '',
      scope,
      a === 'diagnostic' ? readStartup().logDir : undefined,
      target && approval ? { target, approval } : undefined,
    );
  }
  throw new Error('UNKNOWN_OPERATION');
}
run()
  .then((result) => console.log(JSON.stringify(result, null, 2)))
  .catch((e) => {
    console.error(e instanceof Error && /^[A-Z_]+$/.test(e.message) ? e.message : 'CARE_FAILED');
    process.exitCode = 1;
  });
