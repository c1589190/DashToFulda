import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SeatId } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { resolveAuth } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { Principal } from "./types.js";
import type { DecisionRuntimeService } from "./service.js";
import { DeliberationExecutor, type DeliberationRunResult } from "./agent-executor.js";
import type { SeatAgentConfig } from "./agent-config.js";
import type { AgentStage, SeatModel } from "./agent-model.js";

interface StartInput {
  operationId: string;
  openingHour: number;
  stage: AgentStage;
  seats?: SeatId[];
  maxModelCalls?: number;
}
interface Job {
  operationId: string;
  digest: string;
  openingHour: number;
  stage: AgentStage;
  seats: SeatId[];
  status: "running" | "finished" | "failed" | "interrupted";
  calls: number;
  reportedTokens: number;
  callsWithUsage: number;
  result?: DeliberationRunResult;
  errorCode?: string;
}
interface Config { seats: SeatAgentConfig[]; model: SeatModel }
const registries = new WeakMap<DecisionRuntimeService, AgentJobs>();

export function agentJobs(service: DecisionRuntimeService) {
  let jobs = registries.get(service);
  if (!jobs) {
    jobs = new AgentJobs(service);
    registries.set(service, jobs);
  }
  return jobs;
}

class AgentJobs {
  private active?: Job;
  private config?: Config;
  constructor(private service: DecisionRuntimeService) {}

  configure(config: Config) {
    if (this.active) throw new RuntimeError("AGENT_BUSY", "已有任务运行中");
    this.config = config;
  }

  private path(operationId: string) {
    return join(this.service.store.rootDir, "agent-runs", `${digestOf(operationId)}.json`);
  }

  private authorize(principal: Principal) {
    const campaign = this.service.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "工作存档尚未初始化");
    resolveAuth(this.service.deps, campaign, principal).require("round.control");
  }

  status(principal: Principal, operationId: string): Job {
    this.authorize(principal);
    if (this.active?.operationId === operationId) return structuredClone(this.active);
    const path = this.path(operationId);
    if (!existsSync(path)) throw new RuntimeError("AGENT_RUN_UNKNOWN", "任务不存在");
    const job = readJsonFile<Job>(path);
    if (job.status === "running") job.status = "interrupted";
    return job;
  }

  start(principal: Principal, input: StartInput, retry = false) {
    this.authorize(principal);
    const digest = digestOf({ input, retry });
    const path = this.path(input.operationId);
    if (existsSync(path)) {
      const prior = this.status(principal, input.operationId);
      if (prior.digest !== digest) throw new RuntimeError("CONFLICT", "操作编号已用于不同任务");
      return prior;
    }
    if (!this.config) throw new RuntimeError("AGENT_NOT_CONFIGURED", "启动服务时须指定 --llm");
    if (this.active) throw new RuntimeError("AGENT_BUSY", "已有席位任务运行中");
    const { openingHour, stage, operationId } = input;
    const round = this.service.store.readRound(openingHour);
    if (!round || round.phase !== `${stage}_intake` || this.service.getRoundStatus(principal).officialHour !== openingHour) {
      throw new RuntimeError("INVALID_ROUND_STATE", "所选回合或阶段未收单");
    }
    const activity = this.service.getActivityStatus(principal, { openingHour, stage });
    if (activity.control.paused) throw new RuntimeError("DELIBERATION_PAUSED", "研判已暂停");
    const wanted = input.seats ?? this.config.seats.map(s => s.seat);
    const selected = this.config.seats.filter(s => wanted.includes(s.seat));
    if (!wanted.length || selected.length !== wanted.length || retry && !input.seats) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "须指定已配置且不重复的席位");
    }
    const seats = selected.filter(s => !Object.values(round.intake).some(r =>
      r.stage === stage && r.seat === s.seat && r.status === "confirmed"));
    if (!seats.length) throw new RuntimeError("AGENT_ALREADY_CONFIRMED", "所选席位均已确认");
    const job: Job = { operationId, digest, openingHour, stage, seats: seats.map(s => s.seat),
      status: "running", calls: 0, reportedTokens: 0, callsWithUsage: 0 };
    const counted = (model: SeatModel): SeatModel => ({ generate: context => {
      job.calls++;
      return model.generate({ ...context, onUsage(tokens) {
        job.reportedTokens += tokens;
        job.callsWithUsage++;
      } });
    } });
    const executor = new DeliberationExecutor({
      service: this.service, model: counted(this.config.model), concurrency: seats.length,
      seats: seats.map(s => s.modelAdapter ? { ...s, modelAdapter: counted(s.modelAdapter) } : s),
      maxModelCalls: input.maxModelCalls,
    });
    writeJsonAtomic(path, job);
    this.active = job;
    void executor.runStage({ openingHour, stage }).then(result => {
      job.result = result;
      job.status = "finished";
    }, () => {
      job.status = "failed";
      job.errorCode = "AGENT_RUN_FAILED";
    }).finally(() => {
      this.active = undefined;
      try { writeJsonAtomic(path, job); }
      catch { this.service.deps.logger?.warn("agent.run.storage_failed", { operation: "runtime", result: "failed",
        errorCode: "WORK_STORAGE_ERROR", gameHour: openingHour, phase: stage }); }
    });
    return structuredClone(job);
  }
}
