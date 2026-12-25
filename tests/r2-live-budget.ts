import { mkdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export const liveRequestLimit = 12;

function reject(code: string): never {
  throw Object.assign(new Error(code), { code });
}

/** 一次授权只允许绑定一个临时局。预占请求后才联网，崩溃或超时不退还次数。 */
export function bindLiveBudget(path: string, saveDir: string, resume: boolean) {
  if (!isAbsolute(path)) reject('LIVE_BUDGET_PATH_REQUIRED');
  const owner = realpathSync(saveDir);
  const marker = join(path, 'campaign');
  if (!resume) {
    try {
      mkdirSync(path, { mode: 0o700 });
      writeFileSync(marker, owner, { flag: 'wx', mode: 0o600 });
    } catch { reject('LIVE_BUDGET_UNAVAILABLE'); }
  } else {
    try {
      if (readFileSync(marker, 'utf8') !== owner) reject('LIVE_BUDGET_MISMATCH');
    } catch { reject('LIVE_BUDGET_MISMATCH'); }
  }
  return () => {
    for (let index = 1; index <= liveRequestLimit; index++) {
      try {
        writeFileSync(join(path, `request-${index}`), '', { mode: 0o600, flag: 'wx' });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') reject('LIVE_BUDGET_UNAVAILABLE');
      }
    }
    reject('AGENT_BUDGET_EXHAUSTED');
  };
}
