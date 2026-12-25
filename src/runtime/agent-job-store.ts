import { existsSync, readdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SeatId } from '../model/types.js';
import { readCurrentPointer } from '../storage/campaign-store.js';
import { digestOf } from '../storage/digest.js';
import { readJsonFile, writeJsonAtomic } from '../storage/io.js';
import { withFileLock } from '../storage/lock.js';
import { RuntimeError } from './errors.js';
import type { AgentStage } from './agent-model.js';
import type { DeliberationRunResult } from './agent-executor.js';
import type { DecisionRuntimeService } from './service.js';

export interface StartInput {
  operationId: string;
  openingHour: number;
  stage: AgentStage;
  seats?: SeatId[];
  maxModelCalls?: number;
}
export interface Checkpoint {
  seat: SeatId;
  appointmentId: string;
  status: 'ready' | 'calling' | 'waiting' | 'applying' | 'completed' | 'paused' | 'cancelled';
  calls: number;
  retries: number;
  tokens: number;
  withUsage: number;
  nextAt?: number;
  errorCode?: string;
  pending?: { id: string; digest: string; chat: boolean };
  receipts: string[];
}
export interface Job extends StartInput {
  digest: string;
  seats: SeatId[];
  status: 'running' | 'finished' | 'failed' | 'interrupted' | 'paused' | 'cancelled' | 'queued';
  calls: number;
  reportedTokens: number;
  callsWithUsage: number;
  result?: DeliberationRunResult;
  errorCode?: string;
  version: number;
  budget?: number;
  campaignId: string;
  hostId: string;
  hostAppointment: string;
  baseline: string;
  progress: Checkpoint[];
  delays: number[];
  owner?: { id: string; machine: string; pid: number; heartbeat: number };
  updatedAt: number;
}
export const leaseMs = 15_000;
export function owner(now: number) {
  return { id: randomUUID(), machine: hostname(), pid: process.pid, heartbeat: now };
}
export function expired(job: Job, now: number) {
  const o = job.owner;
  if (
    !o ||
    o.machine !== hostname() ||
    !Number.isSafeInteger(o.pid) ||
    o.pid < 1 ||
    !Number.isFinite(o.heartbeat) ||
    now - o.heartbeat < leaseMs
  )
    return false;
  try {
    process.kill(o.pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ESRCH';
  }
}
export function baseline(service: DecisionRuntimeService) {
  const p = readCurrentPointer(service.deps.saveDir);
  return digestOf([p.campaignId, p.hour, p.statePath, p.formalNodeId, p.formalRevision, p.activeWorkspace]);
}
export function conflict(): never {
  throw new RuntimeError('VERSION_CONFLICT', '任务已变化，请刷新后核对');
}

/** 固定工作区：切换正式线后，旧执行者不能往新工作区写检查点。 */
export class JobStore {
  readonly dir: string;
  constructor(
    root: string,
    readonly now: () => number = Date.now,
  ) {
    this.dir = join(root, 'agent-runs');
  }
  locked<T>(fn: () => T) {
    return withFileLock(join(this.dir, '.jobs.lock'), conflict, fn);
  }
  path(id: string) {
    return join(this.dir, `${digestOf(id)}.json`);
  }
  read(id: string) {
    const path = this.path(id);
    if (!existsSync(path)) throw new RuntimeError('AGENT_RUN_UNKNOWN', '任务不存在');
    const job = readJsonFile<Job>(path);
    if (job.operationId !== id) conflict();
    return job;
  }
  all() {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir, { withFileTypes: true })
      .filter((e) => e.isFile() && /^[a-f0-9]{64}\.json$/.test(e.name))
      .map((e) => {
        const job = readJsonFile<Job>(join(this.dir, e.name));
        if (this.path(job.operationId) !== join(this.dir, e.name)) conflict();
        return job;
      });
  }
  view(job: Job) {
    if (!job.progress || !job.version) {
      job.progress = [];
      job.version = 0;
      if (job.status === 'running') {
        job.status = 'interrupted';
        job.errorCode = 'LEGACY_OWNER_UNKNOWN';
      }
    } else if (job.status === 'running' && expired(job, this.now())) job.status = 'interrupted';
    return job;
  }
  save(job: Job) {
    const next = { ...job, updatedAt: this.now(), version: job.version + 1 };
    if (next.owner) next.owner = { ...next.owner, heartbeat: next.updatedAt };
    writeJsonAtomic(this.path(job.operationId), next);
    Object.assign(job, next);
  }
}
