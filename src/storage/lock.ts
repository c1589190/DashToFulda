import { closeSync, mkdirSync, openSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";

export interface LockHandle {
  path: string;
  fd: number;
}

export function acquireFileLock(path: string): LockHandle | null {
  mkdirSync(dirname(path), { recursive: true });
  try {
    return { path, fd: openSync(path, "wx") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return null;
    throw error;
  }
}

export function releaseFileLock(handle: LockHandle | null): void {
  if (!handle) return;
  try {
    closeSync(handle.fd);
  } finally {
    try {
      unlinkSync(handle.path);
    } catch {
      // 锁文件已不存在时忽略。
    }
  }
}

export function withFileLock<T>(
  path: string,
  onBusy: () => never,
  fn: () => T,
): T {
  const handle = acquireFileLock(path);
  if (!handle) onBusy();
  try {
    return fn();
  } finally {
    releaseFileLock(handle);
  }
}
