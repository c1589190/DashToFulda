import { existsSync, realpathSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { resolve, dirname, basename, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { digestOf } from '../storage/digest.js';
import { readCurrentPointer } from '../storage/campaign-store.js';
import { withFileLock } from '../storage/lock.js';
import type { Logger } from '../logging/logger.js';
import { listenViewerServer, type ViewerServerOptions } from './server.js';

interface Instance {
  pid: number;
  id: string;
  host: string;
  port: number;
  identity: string;
}
type Policy = 'ask' | 'cancel' | 'reuse' | 'alternate';
const local = new Set(['127.0.0.1', 'localhost', '::1']);
function canonical(path: string): string {
  const full = resolve(path);
  return existsSync(full) ? realpathSync(full) : join(canonical(dirname(full)), basename(full));
}
function identity(options: ViewerServerOptions) {
  const p = readCurrentPointer(options.saveDir);
  return digestOf([
    canonical(options.saveDir),
    p.campaignId,
    p.activeWorkspace ?? '',
    !!options.readOnly,
    canonical(options.scenarioDir ?? 'assets/scenario'),
  ]);
}
function address(host: string, port: number) {
  return `http://${host === '::1' ? '[::1]' : host}:${port}/`;
}
function read(path: string): Instance | undefined {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
}
function busy(): never {
  throw Object.assign(new Error('INSTANCE_BUSY：启动登记被占用，请核对原进程。'), { code: 'INSTANCE_BUSY' });
}
async function matches(i: Instance, options: ViewerServerOptions) {
  if (!local.has(i.host) || i.host !== (options.host ?? '127.0.0.1') || !Number.isInteger(i.port) || !i.port) return false;
  try {
    if (i.identity !== identity(options)) return false;
    const response = await fetch(address(i.host, i.port) + 'api/instance', {
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(1000),
    });
    return response.ok && response.headers.get('x-fulda-instance') === i.id;
  } catch {
    return false;
  }
}
export function startupPolicy(args = process.argv.slice(2)): Policy {
  if (args.includes('--reuse')) return 'reuse';
  if (args.includes('--alternate')) return 'alternate';
  if (args.includes('--cancel')) return 'cancel';
  return process.stdin.isTTY ? 'ask' : 'cancel';
}
async function choose(policy: Policy, location: string, verified: boolean, writer: boolean) {
  if (policy !== 'ask' || !process.stdin.isTTY) return policy;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const result = await rl.question(
      `${location} 已占用。${verified ? '[r] 复用已验证实例 ' : ''}${writer ? '' : '[a] 新端口 '}[回车] 取消：`,
    );
    return result.trim() === 'r' ? 'reuse' : result.trim() === 'a' ? 'alternate' : 'cancel';
  } finally {
    rl.close();
  }
}
export async function launchViewer(
  options: ViewerServerOptions,
  policy: Policy,
  logger?: Logger,
  prepare?: (bound: ViewerServerOptions) => void,
) {
  const dir = join(homedir(), '.dashtofulda-instances');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || (process.getuid && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))) busy();
  const host = options.host ?? '127.0.0.1',
    requested = options.port ?? 4173;
  const path = join(
    dir,
    digestOf([
      canonical(options.saveDir),
      options.readOnly ? 'reader:' + host + ':' + (requested || randomUUID()) : 'writer',
    ]) + '.json',
  );
  const stamp: Instance = { id: randomUUID(), pid: process.pid, host, port: 0, identity: '' };
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 65535)
    throw new Error('INVALID_PORT：端口范围为 0–65535');
  const prior = withFileLock(path + '.lock', busy, () => {
    const prev = read(path);
    if (prev) {
      try {
        process.kill(prev.pid, 0);
        return prev;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ESRCH') busy();
        unlinkSync(path);
      }
    }
    writeFileSync(path, JSON.stringify(stamp), { flag: 'wx', mode: 0o600 });
    return undefined;
  });
  const release = () => {
    try {
      if (read(path)?.id === stamp.id) unlinkSync(path);
    } catch {
      logger?.warn('runtime.startup_cleanup', {
        operation: 'runtime',
        result: 'failed',
        errorCode: 'INSTANCE_CLEANUP_FAILED',
      });
    }
  };
  const conflict = async (existing?: Instance) => {
    const writer = !!existing && !options.readOnly,
      verified = !!existing && (await matches(existing, options));
    const url = address(host, verified ? existing!.port : requested);
    const code = writer ? 'CAMPAIGN_IN_USE' : 'EADDRINUSE';
    logger?.warn('runtime.startup_conflict', {
      operation: 'runtime',
      result: 'rejected',
      errorCode: code,
      formalState: 'unchanged',
    });
    const action = await choose(policy, url, verified, writer);
    if (action === 'reuse' && existing && verified && (await matches(existing, options)))
      return { url, port: existing.port, reused: true, close: async () => {} };
    if (action === 'alternate' && !writer) return undefined;
    throw Object.assign(
      new Error(
        `${code}：${url} 已占用。${verified ? '可用 --reuse 复用。' : ''}${writer ? '检查本机工作台。' : '可用 --alternate 或 --port 0 换端口。'}`,
      ),
      { code },
    );
  };
  try {
    if (prior) {
      const reused = await conflict(prior);
      if (reused) return reused;
      return launchViewer({ ...options, port: 0 }, 'cancel', logger, prepare);
    }
    const bind = (port: number) => listenViewerServer({ ...options, port, instanceId: stamp.id, prepare });
    let running;
    try {
      running = await bind(requested);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || !requested) throw e;
      await conflict();
      running = await bind(0);
    }
    try {
      stamp.port = running.port;
      stamp.identity = identity(options);
      writeFileSync(path, JSON.stringify(stamp));
    } catch (e) {
      await running.close();
      throw e;
    }
    running.server.once('close', release);
    logger?.info('runtime.startup_ready', { operation: 'runtime', result: 'ok' });
    return { ...running, reused: false };
  } catch (e) {
    if (!prior) release();
    throw e;
  }
}
