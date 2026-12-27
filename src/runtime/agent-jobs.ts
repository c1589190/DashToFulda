import { existsSync } from 'node:fs';
import { digestOf } from '../storage/digest.js';
import { resolveAuth } from './core.js';
import { RuntimeError, toRuntimeError } from './errors.js';
import type { Principal } from './types.js';
import type { DecisionRuntimeService } from './service.js';
import { JobStore, baseline, conflict, expired, owner, type Job, type StartInput } from './agent-job-store.js';
import { JobWorker, reconcile, verifyStage, type JobConfig } from './agent-job-worker.js';

const registries = new WeakMap<DecisionRuntimeService, AgentJobs>();
export function agentJobs(service: DecisionRuntimeService) {
  let jobs = registries.get(service);
  if (!jobs) {
    jobs = new AgentJobs(service);
    registries.set(service, jobs);
  }
  return jobs;
}

function retryPolicy(input?: number[]) {
  const raw = process.env.DASHTOFULDA_AGENT_RETRY_MS;
  const steps =
    input ??
    (raw === undefined
      ? [10000, 30000, 60000]
      : raw === 'off'
        ? []
        : raw.split(',').map((n) => (/^\d+$/.test(n) ? Number(n) : NaN)));
  if (steps.length > 10 || steps.some((ms) => !Number.isSafeInteger(ms) || ms < 0 || ms > 3600000))
    throw new RuntimeError('INVALID_RUNTIME_INPUT', '重试间隔须为最多十个 0 至 3600000 的毫秒数');
  return [...steps];
}

class AgentJobs {
  private config?: JobConfig;
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(private service: DecisionRuntimeService) {}
  private store() {
    return new JobStore(this.service.store.rootDir, this.config?.now);
  }

  private requireInternal(){
    if(this.service.store.readCampaign()?.externalCommand)throw new RuntimeError('PERMISSION_DENIED','外部指挥档禁止内置执行器');
  }
  configure(config: JobConfig) {
    this.requireInternal();
    if (this.busy) throw new RuntimeError('AGENT_BUSY', '已有任务运行中');
    this.config = { ...config, retryDelaysMs: retryPolicy(config.retryDelaysMs) };
    clearInterval(this.timer);
    this.timer = setInterval(() => this.poll(), 3000).unref();
    this.poll();
  }
  stopPolling() {
    clearInterval(this.timer);
  }
  private poll() {
    try {
      this.resumePending();
    } catch (e) {
      this.service.deps.logger?.warn('agent.recovery.failed', {
        operation: 'runtime',
        result: 'failed',
        errorCode: toRuntimeError(e, 'WORK_STORAGE_ERROR').code,
      });
    }
  }
  private authorize(principal: Principal) {
    const campaign = this.service.store.readCampaign();
    if (!campaign) throw new RuntimeError('WORK_NOT_INITIALIZED', '工作存档尚未初始化');
    const auth = resolveAuth(this.service.deps, campaign, principal);
    auth.require('round.control');
    const appointment = auth.appointmentFor('host');
    if (!auth.host || !appointment) throw new RuntimeError('PERMISSION_DENIED', '仅在任主持人可管理任务');
    return { campaignId: campaign.campaignId, hostId: principal.participantId, hostAppointment: appointment.appointmentId };
  }
  status(principal: Principal, operationId: string) {
    this.authorize(principal);
    const store = this.store();
    return store.view(store.read(operationId));
  }
  list(principal: Principal) {
    this.authorize(principal);
    const store = this.store();
    return store
      .all()
      .map((job) => store.view(job))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .map((job) => ({
        operationId: job.operationId,
        stage: job.stage,
        openingHour: job.openingHour,
        status: job.status,
        version: job.version,
        updatedAt: job.updatedAt,
        errorCode: job.errorCode,
        calls: job.calls,
        reportedTokens: job.reportedTokens,
        callsWithUsage: job.callsWithUsage,
        progress: job.progress.map(({ seat, status, calls, tokens, withUsage, retries, nextAt, errorCode, pending }) => ({
          seat,
          status,
          calls,
          tokens,
          withUsage,
          retries,
          nextAt,
          errorCode,
          needsReview: !!pending,
        })),
      }));
  }
  private launch(store: JobStore, job: Job) {
    this.busy = true;
    const worker = new JobWorker(this.service, store, this.config!, job);
    void worker.run().finally(() => {
      this.busy = false;
    });
  }
  // 无模型的工作台只能提交处置意图，由已配置模型的执行实例认领。
  resumePending() {
    if (!this.config || this.busy) return;
    const store = this.store();
    const available = (job: Job) => job.status === 'queued' || (job.status === 'running' && expired(job, store.now()));
    if (!store.all().some(available)) return;
    const job = store.locked(() => {
      const all = store.all();
      if (all.some((j) => j.status === 'running' && !available(j))) return;
      const item = all.find(available);
      if (
        !item ||
        !item.version ||
        !item.progress?.length ||
        !item.progress.every((p) => this.config!.seats.some((s) => s.seat === p.seat))
      )
        return;
      try {
        reconcile(this.service, item, store.now());
        item.owner = owner(store.now());
        item.status = 'running';
      } catch (e) {
        item.status = 'paused';
        item.errorCode = toRuntimeError(e).code;
        delete item.owner;
      }
      store.save(item);
      if (item.status === 'running') return item;
    });
    if (job) this.launch(store, job);
  }
  act(principal: Principal, id: string, version: number, action: 'retry' | 'cancel' | 'check') {
    this.authorize(principal);
    const store = this.store();
    store.locked(() => {
      const job = store.read(id);
      if (
        !job.version ||
        job.version !== version ||
        !['retry', 'check', 'cancel'].includes(action) ||
        ['cancelled', 'finished'].includes(job.status)
      )
        conflict();
      if (action === 'cancel') {
        job.status = 'cancelled';
        delete job.owner;
        for (const p of job.progress)
          if (p.status !== 'completed') {
            p.status = 'cancelled';
            delete p.nextAt;
          }
      } else {
        if (job.status !== 'paused' && !(job.status === 'running' && expired(job, store.now()))) conflict();
        reconcile(this.service, job, store.now());
        delete job.owner;
        job.status = job.progress.every((p) => p.status === 'completed') ? 'finished' : 'paused';
        if (action === 'retry' && job.status !== 'finished') {
          if (job.progress.some((p) => p.pending)) throw new RuntimeError('AGENT_WRITE_UNKNOWN', '请先核对未决回执');
          if (store.all().some((j) => j.operationId !== id && ['queued', 'running'].includes(j.status))) conflict();
          for (const p of job.progress)
            if (p.status !== 'completed') {
              p.status = 'ready';
              p.retries = 0;
              delete p.errorCode;
              delete p.nextAt;
            }
          // 人工确认授权新一轮预算；累计次数与历史用量不可重置。
          if (job.budget !== undefined) job.maxModelCalls = job.calls + job.budget;
          job.status = 'queued';
          delete job.errorCode;
        }
      }
      store.save(job);
    });
    if (action === 'retry') this.poll();
    return this.status(principal, id);
  }
  start(principal: Principal, input: StartInput, retry = false) {
    this.requireInternal();
    const auth = this.authorize(principal);
    const digest = digestOf({ input, retry });
    const store = this.store();
    let launch = false;
    const job = store.locked(() => {
      if (existsSync(store.path(input.operationId))) {
        const prior = store.read(input.operationId);
        if (prior.digest !== digest) throw new RuntimeError('CONFLICT', '操作编号已用于不同任务');
        return store.view(prior);
      }
      if (!this.config) throw new RuntimeError('AGENT_NOT_CONFIGURED', '启动服务时须指定 --llm');
      if (this.busy || store.all().some((j) => j.version && ['running', 'queued'].includes(j.status)))
        throw new RuntimeError('AGENT_BUSY', '已有席位任务运行中');
      const { openingHour, stage } = input;
      const round = this.service.store.readRound(openingHour);
      if (!round || round.phase !== `${stage}_intake` || this.service.getRoundStatus(principal).officialHour !== openingHour)
        throw new RuntimeError('INVALID_ROUND_STATE', '所选回合或阶段未收单');
      if (this.service.getActivityStatus(principal, { openingHour, stage }).control.paused)
        throw new RuntimeError('DELIBERATION_PAUSED', '研判已暂停');
      const wanted = input.seats ?? this.config.seats.map((s) => s.seat);
      const selected = this.config.seats.filter((s) => wanted.includes(s.seat));
      const budget = input.maxModelCalls;
      if (
        !wanted.length ||
        selected.length !== wanted.length ||
        new Set(wanted).size !== wanted.length ||
        (retry && !input.seats) ||
        (budget !== undefined && (!Number.isSafeInteger(budget) || budget < 1))
      )
        throw new RuntimeError('INVALID_RUNTIME_INPUT', '请核对席位及调用预算');
      const targets = selected.filter(
        (s) => !Object.values(round.intake).some((r) => r.stage === stage && r.seat === s.seat && r.status === 'confirmed'),
      );
      if (!targets.length) throw new RuntimeError('AGENT_ALREADY_CONFIRMED', '所选席位均已确认');
      const value: Job = {
        ...auth,
        operationId: input.operationId,
        digest,
        openingHour,
        stage,
        seats: targets.map((s) => s.seat),
        status: 'running',
        calls: 0,
        reportedTokens: 0,
        callsWithUsage: 0,
        version: 0,
        updatedAt: store.now(),
        baseline: baseline(this.service),
        ...(budget === undefined ? {} : { maxModelCalls: budget, budget }),
        owner: owner(store.now()),
        delays: this.config.retryDelaysMs!,
        progress: targets.map((s) => ({
          seat: s.seat,
          status: 'ready',
          calls: 0,
          retries: 0,
          tokens: 0,
          withUsage: 0,
          receipts: [],
          appointmentId: this.service.authenticateDetail(s.token).auth.appointmentFor('dm', s.seat)?.appointmentId ?? '',
        })),
      };
      verifyStage(this.service, value);
      store.save(value);
      launch = true;
      return value;
    });
    if (launch) this.launch(store, job);
    return structuredClone(job);
  }
}
