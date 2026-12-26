import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { Logger } from "../logging/logger.js";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { digestOf } from "./digest.js";
import { CommitError } from "./errors.js";
import { readJsonFile, writeJsonAtomic } from "./io.js";
import { hydrateState, serializeStateForStorage, writeStateResources, type StateResourceBundle } from "./resources.js";
import { findReconRecovery } from "./recon-store.js";
import { computeResultDigest } from "../simulation/signing.js";
import { verifyHistoryReconBinding } from "./recon-binding.js";
import { findTimelineRecovery } from "../timeline/recovery.js";
import { verifyFrozenReconOrders } from "../reconnaissance/freeze.js";
import { loadCombatManifest } from "./combat-resources.js";
import type { CurrentPointer, LoadedCampaign, RecoveryReport, RoundHistoryFile, StateSnapshotFile } from "./types.js";

const POINTER = "current.json";
const OPENING = "opening.json";
const STATES_DIR = "states";
const HISTORY_DIR = "history";

function safeResolve(root: string, relativePath: string): string {
  if (relativePath.startsWith("/") || relativePath.includes("\\")) {
    throw new CommitError("STORAGE_READ_ERROR", "存档路径必须为相对路径");
  }
  const target = resolve(root, relativePath);
  const rootResolved = resolve(root);
  if (target !== rootResolved && !target.startsWith(rootResolved + sep)) {
    throw new CommitError("STORAGE_READ_ERROR", "存档路径越界");
  }
  return target;
}

function listFilesRecursive(root: string, dir: string): string[] {
  const base = join(root, dir);
  if (!existsSync(base)) return [];
  const output: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        output.push(relative(root, full).split(sep).join("/"));
      }
    }
  };
  walk(base);
  return output;
}

export function readCurrentPointer(saveDir: string): CurrentPointer {
  const path = join(saveDir, POINTER);
  if (!existsSync(path)) {
    throw new CommitError("INVALID_POINTER", "存档缺少当前版本指针");
  }
  let value: unknown;
  try {
    value = readJsonFile<unknown>(path);
  } catch {
    throw new CommitError("INVALID_POINTER", "当前版本指针无法解析");
  }
  const pointer = value as Partial<CurrentPointer>;
  const commonInvalid =
    !pointer ||
    (pointer.schemaVersion !== 1 && pointer.schemaVersion !== 2) ||
    typeof pointer.campaignId !== "string" ||
    typeof pointer.hour !== "number" ||
    typeof pointer.statePath !== "string" ||
    !Array.isArray(pointer.historyPaths) ||
    !pointer.historyPaths.every((item) => typeof item === "string");
  const timelineInvalid =
    pointer?.schemaVersion === 2 &&
    (pointer.formatVersion !== 1 ||
      typeof pointer.formalBranchId !== "string" ||
      typeof pointer.formalNodeId !== "string" ||
      typeof pointer.formalRevision !== "number" ||
      typeof pointer.activeWorkspace !== "string");
  if (commonInvalid || timelineInvalid) {
    throw new CommitError("INVALID_POINTER", "当前版本指针字段无效");
  }
  return pointer as CurrentPointer;
}

export function readStateSnapshotFile(
  saveDir: string,
  relativePath: string,
): StateSnapshotFile {
  const path = safeResolve(saveDir, relativePath);
  if (!existsSync(path)) {
    throw new CommitError("STORAGE_READ_ERROR", "状态快照不存在");
  }
  let snapshot: StateSnapshotFile;
  try {
    snapshot = readJsonFile<StateSnapshotFile>(path);
  } catch {
    throw new CommitError("STORAGE_READ_ERROR", "状态快照无法解析");
  }
  if (
    !snapshot ||
    snapshot.schemaVersion !== 1 ||
    (snapshot.kind !== "opening" && snapshot.kind !== "state") ||
    !snapshot.state ||
    typeof snapshot.campaignId !== "string" ||
    typeof snapshot.hour !== "number"
  ) {
    throw new CommitError("STORAGE_READ_ERROR", "状态快照字段无效");
  }
  snapshot.state = hydrateState(saveDir, snapshot.state);
  return snapshot;
}

export function initializeStore(
  saveDir: string,
  initialState: CampaignState,
  logger?: Logger,
  resources?: StateResourceBundle,
): CurrentPointer {
  if (initialState.combatRules) {
    const manifest = loadCombatManifest(saveDir, initialState.combatRules);
    if (manifest.version === "R2" && !manifest.synthetic && (!initialState.formations.metadata?.activeSeats || !manifest.rules.r2Campaign)) throw new Error("RULES_NOT_READY：R2 需要锁定分区席位和规则");
  }
  writeStateResources(saveDir, resources);
  const opening: StateSnapshotFile = {
    schemaVersion: 1,
    kind: "opening",
    campaignId: initialState.campaignId,
    hour: initialState.hour,
    state: serializeStateForStorage(saveDir, cloneCampaignState(initialState)),
  };
  writeJsonAtomic(join(saveDir, OPENING), opening);
  const pointer: CurrentPointer = {
    schemaVersion: 1,
    campaignId: initialState.campaignId,
    hour: initialState.hour,
    statePath: OPENING,
    historyPaths: [],
    lastCommit: null,
  };
  writeJsonAtomic(join(saveDir, POINTER), pointer);
  logger?.info("campaign.initialized", {
    operation: "store",
    result: "ok",
    campaignId: initialState.campaignId,
    gameHour: initialState.hour,
    counts: { historyRecords: 0 },
  });
  return pointer;
}

function findRecovery(
  saveDir: string,
  pointer: CurrentPointer,
  extraReferenced: string[] = [],
): RecoveryReport {
  const referenced = new Set<string>([
    pointer.statePath,
    ...pointer.historyPaths,
    ...pointer.historyPaths.map(path => path.replace(/^history\/round-\d+-(\d+)-/, (_,hour) => `states/H${Number(hour)}-`)),
    ...extraReferenced,
  ]);
  const orphanFiles: string[] = [];
  for (const file of [
    ...listFilesRecursive(saveDir, STATES_DIR),
    ...listFilesRecursive(saveDir, HISTORY_DIR),
  ]) {
    if (!referenced.has(file)) {
      orphanFiles.push(file);
    }
  }
  const tempFiles: string[] = [];
  const allFiles = [
    ...listFilesRecursive(saveDir, STATES_DIR),
    ...listFilesRecursive(saveDir, HISTORY_DIR),
  ];
  if (existsSync(saveDir)) {
    for (const entry of readdirSync(saveDir)) {
      const full = join(saveDir, entry);
      if (statSync(full).isFile()) {
        allFiles.push(entry);
      }
    }
  }
  for (const file of allFiles) {
    const name = file.split("/").pop() ?? file;
    if (name.startsWith(".") && name.endsWith(".tmp")) {
      tempFiles.push(file);
    }
  }
  return {
    orphanFiles: [...new Set(orphanFiles)].sort(),
    tempFiles: [...new Set(tempFiles)].sort(),
  };
}

export function loadPublishedCampaign(
  saveDir: string,
  options: { logger?: Logger; log?: boolean } = {},
): LoadedCampaign {
  const pointer = readCurrentPointer(saveDir);
  const snapshot = readStateSnapshotFile(saveDir, pointer.statePath);
  if (
    snapshot.campaignId !== pointer.campaignId ||
    snapshot.hour !== pointer.hour
  ) {
    throw new CommitError("STORAGE_READ_ERROR", "当前状态与版本指针不一致");
  }
  if (
    snapshot.state.campaignId !== pointer.campaignId ||
    snapshot.state.hour !== pointer.hour
  ) {
    throw new CommitError("STORAGE_READ_ERROR", "当前状态缺少战局身份或时钟不一致");
  }
  const timelineRecovery = findTimelineRecovery(saveDir, pointer);
  const baseRecovery = findRecovery(saveDir, pointer, timelineRecovery.referencedPaths);
  const reconRecovery =
    pointer.schemaVersion === 2
      ? { orphanFiles: [], tempFiles: [] }
      : findReconRecovery(saveDir);
  const recovery: RecoveryReport = {
    orphanFiles: [
      ...new Set([
        ...baseRecovery.orphanFiles,
        ...reconRecovery.orphanFiles,
        ...timelineRecovery.orphanFiles,
      ]),
    ].sort(),
    tempFiles: [
      ...new Set([
        ...baseRecovery.tempFiles,
        ...reconRecovery.tempFiles,
        ...timelineRecovery.tempFiles,
      ]),
    ].sort(),
  };
  if (options.log !== false) {
    if (recovery.orphanFiles.length > 0 || recovery.tempFiles.length > 0) {
      options.logger?.warn("store.recovered", {
        operation: "store",
        result: "recovered",
        campaignId: pointer.campaignId,
        gameHour: pointer.hour,
        counts: {
          orphanFiles: recovery.orphanFiles.length,
          tempFiles: recovery.tempFiles.length,
          historyRecords: pointer.historyPaths.length,
        },
      });
    } else {
      options.logger?.info("store.loaded", {
        operation: "store",
        result: "ok",
        campaignId: pointer.campaignId,
        gameHour: pointer.hour,
        counts: { historyRecords: pointer.historyPaths.length },
      });
    }
  }
  return { pointer, state: cloneCampaignState(snapshot.state), recovery };
}

export function parseRoundHistory(
  saveDir: string,
  relativePath: string,
): RoundHistoryFile {
  const path = safeResolve(saveDir, relativePath);
  if (!existsSync(path)) {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史文件不存在");
  }
  let history: RoundHistoryFile;
  try {
    history = readJsonFile<RoundHistoryFile>(path);
  } catch {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史文件无法解析");
  }
  if (
    !history ||
    history.schemaVersion !== 1 ||
    typeof history.digest !== "string" ||
    !history.signature ||
    history.signature.role !== "gm" ||
    history.signature.digest !== history.digest
  ) {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史字段无效");
  }
  if (history.frozenRecon) {
    try {
      verifyFrozenReconOrders(history.frozenRecon);
    } catch {
      throw new CommitError("STORAGE_READ_ERROR", "轮次历史侦察原令摘要不一致");
    }
    if (
      history.frozenRecon.campaignId !== history.campaignId ||
      history.frozenRecon.turn !== history.openingHour
    ) {
      throw new CommitError("STORAGE_READ_ERROR", "轮次历史侦察原令时窗不一致");
    }
  }
  if (history.reconRefereeInput) {
    if (
      history.reconRefereeInput.turn !== history.openingHour ||
      history.reconRefereeInput.targetTurn !== history.closingHour
    ) {
      throw new CommitError("STORAGE_READ_ERROR", "轮次历史侦察裁定时窗不一致");
    }
  }
  if ((history.rulesVersion === "R2" || history.r2) &&
      (!history.refereeInput || digestOf(history.refereeInput) !== history.refereeDigest)) {
    throw new CommitError("STORAGE_READ_ERROR", "R2 轮次裁判输入与已签署依据不一致");
  }
  history.stateAfter = hydrateState(saveDir, history.stateAfter);
  if (history.reconPublication?.result) {
    const { result } = history.reconPublication;
    result.stateAfter = hydrateState(saveDir, result.stateAfter);
  }
  verifyHistoryReconBinding(history);
  const expected = computeResultDigest({
    campaignId: history.campaignId,
    openingHour: history.openingHour,
    closingHour: history.closingHour,
    window: { startHour: history.openingHour, endHour: history.closingHour },
    openingDigest: history.openingDigest,
    ordersDigest: history.ordersDigest,
    refereeDigest: history.refereeDigest,
    ...(history.reconDigest ? { reconDigest: history.reconDigest } : {}),
    phases: history.phases,
    candidateState: history.stateAfter,
    ...(history.combatAdjudication ? { combatAdjudication: history.combatAdjudication } : {}),
    events: history.events,
    ...(history.rulesVersion ? { rulesVersion: history.rulesVersion } : {}),
    ...(history.rulesDigest ? { rulesDigest: history.rulesDigest } : {}),
    ...(history.r1 ? { r1: history.r1 } : {}),
    ...(history.r2 ? { r2: history.r2 } : {}),
  });
  if (expected !== history.digest) {
    throw new CommitError("STORAGE_READ_ERROR", "轮次历史摘要不一致");
  }
  return history;
}

export interface PublishedRound {
  historyPath: string;
  history: RoundHistoryFile;
}

export interface PublishedChain {
  pointer: CurrentPointer;
  openingState: CampaignState;
  rounds: PublishedRound[];
}

export function loadPublishedChain(saveDir: string): PublishedChain {
  const pointer = readCurrentPointer(saveDir);
  const openingSnapshot = readStateSnapshotFile(saveDir, OPENING);
  if (openingSnapshot.kind !== "opening" || openingSnapshot.campaignId !== pointer.campaignId) {
    throw new CommitError("STORAGE_READ_ERROR", "开局快照与战局不一致");
  }
  const rounds: PublishedRound[] = [];
  for (const historyPath of pointer.historyPaths) {
    rounds.push({ historyPath, history: parseRoundHistory(saveDir, historyPath) });
  }
  return {
    pointer,
    openingState: cloneCampaignState(openingSnapshot.state),
    rounds,
  };
}

export const STORE_PATHS = { POINTER, OPENING, STATES_DIR, HISTORY_DIR } as const;
