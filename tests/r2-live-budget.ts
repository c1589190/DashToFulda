import { mkdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

function reject(code: string): never {
  throw Object.assign(new Error(code), { code });
}

/** 每个运行目录绑定一个临时局。发送前登记，恢复后继续累计，不设次数上限。 */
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
  let index = 1;
  return () => {
    for (;; index++) {
      try {
        writeFileSync(join(path, `request-${index}`), '', { mode: 0o600, flag: 'wx' });
        index++;
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') reject('LIVE_BUDGET_UNAVAILABLE');
      }
    }
  };
}
