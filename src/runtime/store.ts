import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { serializeStateForStorage, hydrateState } from '../storage/resources.js';
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { activeWorkspaceRoot, workspaceWorkDir } from "../storage/workspace.js";
import { RuntimeError } from "./errors.js";
import type { CampaignWorkFile } from "./types.js";
import type { RoundWorkFile, TrialResultFile } from "./work-types.js";
import { normalizeCommandAssessments, normalizeCommandInterpretations } from "./command-intent-store.js";

export function padHour(hour: number): string {
  return String(hour).padStart(3, "0");
}

function stripReceiptCredentials(file: CampaignWorkFile): CampaignWorkFile {
  for (const receipt of Object.values(file.receipts)) {
    if (receipt.method === "participant_assign" && receipt.result && typeof receipt.result === "object") {
      delete (receipt.result as { credential?: string }).credential;
    }
  }
  return file;
}

export class WorkStore {
  readonly saveDir: string;
  private readonly workspaceRoot?: string;

  private readonly authorityRoot?:string;
  constructor(saveDir: string, options: { workspaceRoot?: string; authorityRoot?:string } = {}) {
    this.authorityRoot=options.authorityRoot;
    this.saveDir = resolve(saveDir);
    if (options.workspaceRoot) this.workspaceRoot = resolve(options.workspaceRoot);
  }

  /** 随正式入口切换解析当前工作区，分支显式传入独立根目录。 */
  get rootDir(): string {
    return this.workspaceRoot
      ? workspaceWorkDir(this.workspaceRoot)
      : workspaceWorkDir(activeWorkspaceRoot(this.saveDir));
  }

  get campaignPath(): string {
    return join(this.authorityRoot ?? this.saveDir, "work", "campaign.json");
  }

  roundPath(openingHour: number): string {
    return join(this.rootDir, "rounds", `H${padHour(openingHour)}.json`);
  }

  chatPath(openingHour: number): string {
    return join(this.rootDir, "chat", `H${padHour(openingHour)}.json`);
  }

  trialPath(openingHour: number, trialId: string): string {
    return join(this.rootDir, "rounds", `H${padHour(openingHour)}`, "trials", `${trialId}.json`);
  }

  exists(): boolean {
    return existsSync(this.campaignPath);
  }

  readCampaign(): CampaignWorkFile | null {
    if (!existsSync(this.campaignPath)) return null;
    let raw: Partial<CampaignWorkFile>;
    try {
      raw = readJsonFile<Partial<CampaignWorkFile>>(this.campaignPath);
    } catch {
      throw new RuntimeError("WORK_STORAGE_ERROR", "DM–GM 工作存档无法解析");
    }
    if (
      !raw ||
      raw.schemaVersion !== 1 ||
      typeof raw.campaignId !== "string" ||
      typeof raw.version !== "number" ||
      !raw.participants ||
      !Array.isArray(raw.appointments) ||
      !Array.isArray(raw.delegations) ||
      !raw.receipts
    ) {
      throw new RuntimeError("WORK_STORAGE_ERROR", "DM–GM 工作存档字段无效");
    }
    const file = raw as CampaignWorkFile;
    if (!Array.isArray(file.memories)) file.memories = [];
    return stripReceiptCredentials(file);
  }

  writeCampaign(file: CampaignWorkFile): void {
    if(this.authorityRoot) throw Error('BRANCH_AUTHORITY_READ_ONLY');
    mkdirSync(join(this.saveDir, "work"), { recursive: true });
    if (!Array.isArray(file.memories)) file.memories = [];
    // 首次调用仍返回新凭据，收据和后续重试只保留任职信息。
    writeJsonAtomic(this.campaignPath, stripReceiptCredentials(structuredClone(file)));
  }

  readRound(openingHour: number): RoundWorkFile | null {
    const path = this.roundPath(openingHour);
    if (!existsSync(path)) return null;
    let raw: Partial<RoundWorkFile>;
    try {
      raw = readJsonFile<Partial<RoundWorkFile>>(path);
    } catch {
      throw new RuntimeError("WORK_STORAGE_ERROR", "回合工作存档无法解析");
    }
    if (
      !raw ||
      raw.schemaVersion !== 1 ||
      typeof raw.campaignId !== "string" ||
      raw.openingHour !== openingHour ||
      typeof raw.version !== "number" ||
      typeof raw.phase !== "string" ||
      !raw.intake ||
      !Array.isArray(raw.inquiries) ||
      !Array.isArray(raw.responses) ||
      !Array.isArray(raw.tasks) ||
      !Array.isArray(raw.drafts) ||
      !Array.isArray(raw.trials) ||
      !raw.receipts
    ) {
      throw new RuntimeError("WORK_STORAGE_ERROR", "回合工作存档字段无效");
    }
    const file = raw as RoundWorkFile;
    if (!Array.isArray(file.inquiries)) file.inquiries = [];
    if (!Array.isArray(file.responses)) file.responses = [];
    if (!Array.isArray(file.escalations)) file.escalations = [];
    if (!Array.isArray(file.disclosures)) file.disclosures = [];
    if (!Array.isArray(file.reportDeliveries)) file.reportDeliveries = [];
    if (!Array.isArray(file.deliberations)) file.deliberations = [];
    if (!file.deliberationControl || typeof file.deliberationControl !== "object") {
      file.deliberationControl = {};
    }
    if (!Array.isArray(file.letters)) file.letters = [];
    const intents = normalizeCommandInterpretations(file.commandInterpretations);
    if (!intents) {
      throw new RuntimeError("WORK_STORAGE_ERROR", "回合工作存档命令意图字段无效");
    }
    file.commandInterpretations = intents;
    const assessments = normalizeCommandAssessments(file.commandAssessments);
    if (!assessments) {
      throw new RuntimeError("WORK_STORAGE_ERROR", "回合工作存档命令审核意见字段无效");
    }
    file.commandAssessments = assessments;
    return file;
  }

  writeRound(file: RoundWorkFile): void {
    mkdirSync(join(this.rootDir, "rounds"), { recursive: true });
    writeJsonAtomic(this.roundPath(file.openingHour), file);
  }

  listRoundHours(): number[] {
    const dir = join(this.rootDir, "rounds");
    if (!existsSync(dir)) return [];
    const hours: number[] = [];
    for (const entry of readdirSync(dir)) {
      const match = /^H(\d{3})\.json$/.exec(entry);
      if (match) hours.push(Number(match[1]));
    }
    return hours.sort((a, b) => a - b);
  }

  readTrial(openingHour: number, trialId: string): TrialResultFile | null {
    const path = this.trialPath(openingHour, trialId);
    if (!existsSync(path)) return null;
    let raw: TrialResultFile;
    try {
      raw = readJsonFile<TrialResultFile>(path);
    } catch {
      throw new RuntimeError("WORK_STORAGE_ERROR", "试算工作存档无法解析");
    }
    if (
      !raw ||
      raw.schemaVersion !== 1 ||
      raw.trialId !== trialId ||
      raw.openingHour !== openingHour ||
      !raw.result ||
      !raw.refereeInput
    ) {
      throw new RuntimeError("WORK_STORAGE_ERROR", "试算工作存档字段无效");
    }
    raw.result.candidateState = hydrateState(this.saveDir,raw.result.candidateState);
    return raw;
  }

  writeTrial(file: TrialResultFile): void {
    const path = this.trialPath(file.openingHour, file.trialId);
    mkdirSync(join(this.rootDir, "rounds", `H${padHour(file.openingHour)}`, "trials"), {
      recursive: true,
    });
    const candidateState = serializeStateForStorage(this.saveDir,file.result.candidateState);
    writeJsonAtomic(path, {...file,result:{...file.result,candidateState}});
  }
}
