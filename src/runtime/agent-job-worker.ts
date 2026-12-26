import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SeatId } from '../model/types.js';
import { FORMAL_LOCK } from '../timeline/paths.js';
import { withFileLock } from '../storage/lock.js';
import { readChatRound } from './chat-store.js';
import { resolveAuth } from './core.js';
import type { DecisionRuntimeService } from './service.js';
import { RuntimeError, toRuntimeError } from './errors.js';
import type { SeatAgentConfig } from './agent-config.js';
import type { SeatModel, SeatModelContext } from './agent-model.js';
import { stoppedSeat } from './agent-seat-guard.js';
import { DeliberationExecutor } from './agent-executor.js';
import { jobFence } from './agent-job-fence.js';
import { baseline, conflict, type Checkpoint, type Job, type JobStore } from './agent-job-store.js';

export interface JobConfig {
  seats: SeatAgentConfig[];
  model: SeatModel;
  retryDelaysMs?: number[];
  now?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export function verifyStage(service: DecisionRuntimeService, job: Job) {
  const campaign = service.store.readCampaign();
  if (!campaign || campaign.campaignId !== job.campaignId || baseline(service) !== job.baseline)
    throw new RuntimeError('STALE_OPENING', '正式节点已变化');
  const auth = resolveAuth(service.deps, campaign, { participantId: job.hostId });
  if (!auth.host || auth.appointmentFor('host')?.appointmentId !== job.hostAppointment)
    throw new RuntimeError('PERMISSION_DENIED', '原主持授权已失效');
  const round = service.store.readRound(job.openingHour);
  if (!round || round.phase !== `${job.stage}_intake`) throw new RuntimeError('INVALID_ROUND_STATE', '收单阶段已变化');
  return round;
}

function pause(point: Checkpoint, code: string) {
  point.status = 'paused';
  point.errorCode = code;
  delete point.nextAt;
}
function defer(job: Job, p: Checkpoint, now: number, code: string) {
  const delay = job.delays[p.retries];
  if (delay === undefined || job.calls >= (job.maxModelCalls ?? Infinity)) return pause(p, code);
  p.nextAt = now + delay;
  p.status = 'waiting';
  p.errorCode = code;
  p.retries++;
}

export function reconcile(service: DecisionRuntimeService, job: Job, now: number) {
  const round = verifyStage(service, job);
  for (const p of job.progress) {
    if (p.pending) {
      const { id, chat, digest } = p.pending;
      const source = chat ? readChatRound(service.store, job.campaignId, job.openingHour, service.deps.now()) : round;
      const receipt = source.receipts[id];
      if (!receipt || receipt.requestDigest !== digest || receipt.campaignId !== job.campaignId) {
        pause(p, 'AGENT_WRITE_UNKNOWN');
        continue;
      }
      p.receipts.push(id);
      delete p.pending;
    }
    if (
      Object.values(round.intake).some(
        (r) => r.stage === job.stage && r.seat === p.seat && ['confirmed', 'frozen'].includes(r.status),
      )
    ) {
      p.status = 'completed';
      delete p.nextAt;
      delete p.errorCode;
    } else if (p.status === 'calling' || p.status === 'applying') defer(job, p, now, 'AGENT_INTERRUPTED');
  }
}

export class JobWorker {
  private readonly abort = new AbortController();
  constructor(
    private service: DecisionRuntimeService,
    private store: JobStore,
    private config: JobConfig,
    private job: Job,
    private ownerId = job.owner!.id,
  ) {}

  private check() {
    const current = this.store.read(this.job.operationId);
    if (current.status !== 'running' || current.owner?.id !== this.ownerId || current.version !== this.job.version)
      conflict();
  }
  private update(change: () => void) {
    this.store.locked(() => {
      this.check();
      change();
      this.store.save(this.job);
    });
  }
  private seat(p: Checkpoint) {
    const c = this.config.seats.find((c) => c.seat === p.seat);
    if (!c) throw new RuntimeError('AGENT_NOT_CONFIGURED', '未配置原席位');
    const status = stoppedSeat(this.service, c, this.job.stage, this.job.openingHour, p.appointmentId);
    if (status) throw new RuntimeError('AGENT_SEAT_STOPPED', '席位已暂停或控制权已改变');
    return c;
  }
  private guard(p: Checkpoint, markRead = false) {
    this.check();
    if (this.abort.signal.aborted) conflict();
    const round = verifyStage(this.service, this.job);
    this.seat(p);
    if (
      p.pending ||
      p.status === 'paused' ||
      (!markRead &&
        Object.values(round.intake).some((r) => r.seat === p.seat && r.stage === this.job.stage && r.status === 'confirmed'))
    )
      throw new RuntimeError('AGENT_SEAT_STOPPED', '席位已确认或需核对');
  }
  private write = (seat: SeatId, receipt: NonNullable<Checkpoint['pending']>, write: () => void) => {
    const p = this.job.progress.find((item) => item.seat === seat)!;
    withFileLock(join(this.service.deps.saveDir, FORMAL_LOCK), conflict, () =>
      this.store.locked(() => {
        this.guard(p, receipt.chat && receipt.id.startsWith('agent-chat-read:'));
        p.pending = receipt;
        this.store.save(this.job);
        write();
        p.receipts.push(receipt.id);
        delete p.pending;
        this.store.save(this.job);
      }),
    );
  };
  private async generate(p: Checkpoint, model: SeatModel, context: SeatModelContext) {
    const job = this.job,
      signal = this.abort.signal;
    const fields = { operation: 'runtime', campaignId: job.campaignId, gameHour: job.openingHour, phase: job.stage };
    this.update(() => {
      this.guard(p);
      if (job.calls >= (job.maxModelCalls ?? Infinity)) throw new RuntimeError('AGENT_BUDGET_EXHAUSTED', '本任务调用预算已用完');
      job.calls++;
      p.calls++;
      p.status = 'calling';
      delete p.nextAt;
      delete p.errorCode;
    });
    const started = this.store.now();
    let usage: number | undefined;
    this.service.deps.logger?.info('agent.request.started', { ...fields, result: 'started', attempt: p.calls });
    let reply;
    try {
      reply = await model.generate({
        ...context,
        signal,
        budgetRemaining: Math.min(context.budgetRemaining, (job.maxModelCalls ?? Infinity) - job.calls + 1),
        onUsage: (n) => {
          if (Number.isSafeInteger(n) && n >= 0) usage = n;
        },
      });
    } catch (error) {
      const cause = toRuntimeError(error, 'AGENT_MODEL_FAILED');
      const retryable =
        cause.code === 'AGENT_MODEL_TIMEOUT' || (cause.code === 'AGENT_MODEL_FAILED' && cause.details?.retryable === true);
      this.update(() => {
        this.guard(p);
        if (retryable) defer(job, p, this.store.now(), cause.code);
        else pause(p, cause.code);
      });
      this.service.deps.logger?.warn('agent.request.failed', {
        ...fields,
        result: 'failed',
        attempt: p.calls,
        errorCode: cause.code,
        usageKnown: false,
        formalState: 'unchanged',
        durationMs: this.store.now() - started,
      });
      // 退出本席当前轮次，避免一席退避阻塞其他席位继续决策。
      throw cause;
    }
    this.update(() => {
      this.guard(p);
      p.status = 'applying';
      if (usage !== undefined) {
        p.withUsage++;
        p.tokens += usage;
        job.callsWithUsage++;
        job.reportedTokens += usage;
      }
    });
    this.service.deps.logger?.info('agent.request.completed', {
      ...fields,
      result: 'completed',
      attempt: p.calls,
      usageKnown: usage !== undefined,
      usageTokens: usage,
      durationMs: this.store.now() - started,
    });
    return reply;
  }

  private async dispatch() {
    const job = this.job,
      signal = this.abort.signal;
    while (!signal.aborted) {
      this.check();
      const targets = job.progress.filter((p) => p.status === 'ready' || p.status === 'waiting');
      if (!targets.length) return;
      const now = this.store.now();
      const delay = Math.min(...targets.map((p) => p.nextAt ?? now)) - now;
      if (delay > 0) {
        if (this.config.wait) await this.config.wait(delay, signal);
        else await sleep(delay, undefined, { signal });
        continue;
      }
      const seats: SeatAgentConfig[] = [];
      for (const p of targets) {
        if ((p.nextAt ?? now) > now) continue;
        try {
          this.guard(p);
          const config = this.seat(p);
          const adapter = config.modelAdapter ?? this.config.model;
          seats.push({ ...config, modelAdapter: { generate: (c) => this.generate(p, adapter, c) } });
        } catch (e) {
          pause(p, toRuntimeError(e).code);
        }
      }
      if (!seats.length) continue;
      const executor = new DeliberationExecutor({
        service: this.service,
        seats,
        concurrency: seats.length,
        maxModelCalls: job.maxModelCalls,
      });
      const result = await jobFence.run(this.write, () =>
        executor.runStage({ openingHour: job.openingHour, stage: job.stage }),
      );
      this.update(() => {
        job.result = result;
        for (const r of result.results) {
          const p = job.progress.find((item) => item.seat === r.seat)!;
          if (p.status === 'waiting' && r.status === 'error' && p.nextAt !== undefined && r.modelCalls > 0) continue;
          if (p.status !== 'paused') pause(p, r.errorCode ?? 'AGENT_INCOMPLETE');
        }
        reconcile(this.service, job, this.store.now());
      });
    }
  }

  async run() {
    const job = this.job;
    const timer = setInterval(() => {
      try {
        this.update(() => {});
      } catch {
        this.abort.abort();
      }
    }, 4000).unref();
    try {
      await this.dispatch();
      this.update(() => {
        reconcile(this.service, job, this.store.now());
        for (const p of job.progress) {
          if (p.status !== 'completed' && p.status !== 'paused') pause(p, 'AGENT_INCOMPLETE');
        }
        job.status = job.progress.every((p) => p.status === 'completed') ? 'finished' : 'paused';
        job.errorCode = job.progress.find((p) => p.errorCode)?.errorCode;
        delete job.owner;
      });
    } catch (error) {
      try {
        this.store.locked(() => {
          const current = this.store.read(job.operationId);
          if (current.owner?.id !== this.ownerId || current.status !== 'running') return;
          current.status = 'paused';
          current.errorCode = toRuntimeError(error, 'AGENT_RUN_FAILED').code;
          for (const p of current.progress) if (p.status !== 'completed') pause(p, current.errorCode);
          delete current.owner;
          this.store.save(current);
        });
      } catch {
        this.service.deps.logger?.warn('agent.run.storage_failed', {
          operation: 'runtime',
          result: 'failed',
          errorCode: 'WORK_STORAGE_ERROR',
          campaignId: job.campaignId,
          gameHour: job.openingHour,
          phase: job.stage,
        });
      }
    } finally {
      clearInterval(timer);
      this.abort.abort();
    }
  }
}
