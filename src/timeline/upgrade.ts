import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { cloneCampaignState } from "../model/campaign.js";
import { RuntimeError } from "../runtime/errors.js";
import { WorkStore } from "../runtime/store.js";
import { parseRoundHistory, readCurrentPointer, readStateSnapshotFile } from "../storage/campaign-store.js";
import { withFileLock } from '../storage/lock.js';
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { serializeStateForStorage } from "../storage/resources.js";
import type { CurrentPointer, StateSnapshotFile } from "../storage/types.js";
import { mapLegacyTimeline } from "./legacy.js";
import {
  assertSafeId,
  FORMAL_LOCK,
  BRANCHES_DIR,
  NODES_DIR,
  padHour,
  safeResolve,
  TIMELINE_DIR,
  TIMELINE_META,
  TIMELINE_RECEIPTS_DIR,
  TIMELINE_STATES_DIR,
  timelineBranchPath,
  timelineNodePath,
  timelineReceiptPath,
} from "./paths.js";
import { readNodeState } from "./state.js";
import type {
  TimelineBranchRecord,
  TimelineFaultInjector,
  TimelineMeta,
  TimelineNodeRecord,
  TimelineReceipt,
  UpgradeTimelineResult,
} from "./types.js";

const LEGACY_BACKUP_ITEMS = [
  "current.json",
  "opening.json",
  "states",
  "history",
  "work",
  "recon",
  "drafts",
] as const;

export interface UpgradeOptions {
  saveDir: string;
  operationId: string;
  actorParticipantId: string;
  requestDigest: string;
  now: string;
  faultInjector?: TimelineFaultInjector;
}

function validateLegacyWork(saveDir: string): void {
  const store = new WorkStore(saveDir);
  if (!store.exists()) return;
  store.readCampaign();
  for (const hour of store.listRoundHours()) store.readRound(hour);
}

function copyLegacyBackup(saveDir: string, backupRelative: string): void {
  const backupAbs = join(saveDir, backupRelative);
  mkdirSync(dirname(backupAbs), { recursive: true });
  const staging = mkdtempSync(`${backupAbs}.partial-`);
  try {
    for (const item of LEGACY_BACKUP_ITEMS) {
      const source = join(saveDir, item);
      if (existsSync(source)) cpSync(source, join(staging, item), { recursive: true });
    }
    renameSync(staging, backupAbs);
  } finally {
    if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  }
}

function verifyUpgradedTimeline(
  saveDir: string,
  expectedNodes: TimelineNodeRecord[],
  formalNodeId: string,
): void {
  const byId = new Map<string, TimelineNodeRecord>();
  const nodeDir = join(saveDir, NODES_DIR);
  const files = existsSync(nodeDir) ? readdirSync(nodeDir) : [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const node = readJsonFile<TimelineNodeRecord>(join(nodeDir, file));
    if (node.schemaVersion !== 1 || !node.nodeId || byId.has(node.nodeId)) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的节点索引无效");
    }
    byId.set(node.nodeId, node);
  }
  if (byId.size !== expectedNodes.length) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的节点数量不一致");
  }
  for (const expected of expectedNodes) {
    const node = byId.get(expected.nodeId);
    if (!node || node.stateDigest !== expected.stateDigest || node.kind !== expected.kind) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的节点身份不稳定", {
        nodeId: expected.nodeId,
      });
    }
    readNodeState(saveDir, node);
    if (node.kind === "round") {
      if (!node.historyRef) {
        throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的轮次节点缺少历史引用", {
          nodeId: node.nodeId,
        });
      }
      const history = parseRoundHistory(saveDir, node.historyRef);
      if (digestOf(history.stateAfter) !== node.stateDigest) {
        throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的轮次历史与节点状态不一致", {
          nodeId: node.nodeId,
        });
      }
    }
    let cursor = node.parentId;
    const seen = new Set<string>([node.nodeId]);
    while (cursor) {
      if (seen.has(cursor)) {
        throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的节点父链成环", {
          nodeId: node.nodeId,
        });
      }
      seen.add(cursor);
      const parent = byId.get(cursor);
      if (!parent || parent.campaignId !== node.campaignId) {
        throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的节点父链断裂", {
          nodeId: node.nodeId,
        });
      }
      cursor = parent.parentId;
    }
  }
  if (!byId.has(formalNodeId)) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的正式头节点缺失");
  }
  const branch = readJsonFile<TimelineBranchRecord>(timelineBranchPath(saveDir, "main"));
  if (branch.headNodeId !== formalNodeId || branch.revision !== 1) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的正式分支头无效");
  }
  const meta = readJsonFile<TimelineMeta>(safeResolve(saveDir, TIMELINE_META));
  if (meta.schemaVersion !== 1 || meta.format !== "timeline-v1") {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级后的时间线元数据无效");
  }
}

function existingUpgradeResult(saveDir: string, operationId: string): UpgradeTimelineResult | undefined {
  const pointer = readCurrentPointer(saveDir);
  if (pointer.schemaVersion !== 2) return undefined;
  const receiptPath = timelineReceiptPath(saveDir, operationId);
  if (existsSync(receiptPath)) {
    const receipt = readJsonFile<TimelineReceipt<UpgradeTimelineResult>>(receiptPath);
    return structuredClone(receipt.result);
  }
  const metaPath = safeResolve(saveDir, TIMELINE_META);
  const meta = existsSync(metaPath) ? readJsonFile<TimelineMeta>(metaPath) : undefined;
  if (!meta || meta.upgradeOperationId !== operationId) return undefined;
  const nodes = existsSync(join(saveDir, NODES_DIR))
    ? readdirSync(join(saveDir, NODES_DIR)).filter((file) => file.endsWith(".json")).length
    : 0;
  const branches = existsSync(join(saveDir, BRANCHES_DIR))
    ? readdirSync(join(saveDir, BRANCHES_DIR)).filter((file) => file.endsWith(".json")).length
    : 0;
  return {
    status: "upgraded",
    operationId,
    campaignId: pointer.campaignId,
    format: "timeline-v1",
    ...(meta.legacyBackupPath ? { backupPath: meta.legacyBackupPath } : {}),
    formalBranchId: pointer.formalBranchId ?? "main",
    formalNodeId: pointer.formalNodeId ?? "",
    nodeCount: nodes,
    branchCount: branches,
    counts: { nodes, branches },
  };
}

/** 显式升级旧档：先备份，再构建索引并验证，最后原子切换当前格式指针。 */
export function upgradeLegacyToTimeline(options: UpgradeOptions): UpgradeTimelineResult {
  return withFileLock(join(options.saveDir, FORMAL_LOCK), () => {
    throw new RuntimeError('FORMAL_LINE_LOCKED', '正式线正在写入，请稍后升级');
  }, () => upgradeUnderLock(options));
}

function upgradeUnderLock(options: UpgradeOptions): UpgradeTimelineResult {
  const { saveDir, operationId, actorParticipantId, requestDigest, now } = options;
  assertSafeId(operationId, "操作编号");
  const existing = existingUpgradeResult(saveDir, operationId);
  if (existing) return existing;
  const pointerBefore = readCurrentPointer(saveDir);
  if (pointerBefore.schemaVersion !== 1) {
    const meta = existsSync(safeResolve(saveDir, TIMELINE_META))
      ? readJsonFile<TimelineMeta>(safeResolve(saveDir, TIMELINE_META))
      : undefined;
    if (meta) {
      const result: UpgradeTimelineResult = {
        status: "duplicate",
        operationId,
        campaignId: pointerBefore.campaignId,
        format: "timeline-v1",
        ...(meta.legacyBackupPath ? { backupPath: meta.legacyBackupPath } : {}),
        formalBranchId: pointerBefore.formalBranchId ?? "main",
        formalNodeId: pointerBefore.formalNodeId ?? "",
        nodeCount: 0,
        branchCount: 0,
        counts: { nodes: 0, branches: 0 },
      };
      return result;
    }
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "存档格式标记与时间线索引不一致");
  }

  const mapped = mapLegacyTimeline(saveDir);
  validateLegacyWork(saveDir);
  const hash = digestOf({ campaignId: mapped.campaignId, operationId }).slice(0, 12);
  let backupRelative = `backups/legacy-${hash}`;
  for (let attempt = 1; existsSync(join(saveDir, backupRelative)); attempt++) {
    backupRelative = `backups/legacy-${hash}-${attempt}`;
  }
  const stagingDir = mkdtempSync(join(saveDir, `.timeline-upgrade-${hash}-`));
  const finalDir = join(saveDir, TIMELINE_DIR);
  const previousIndex = join(saveDir, backupRelative, 'previous-timeline');
  let installed = false;
  let archived = false;
  let pointerSwapped = false;
  try {
    copyLegacyBackup(saveDir, backupRelative);
    options.faultInjector?.("upgrade-after-backup");

    mkdirSync(join(stagingDir, "nodes"), { recursive: true });
    mkdirSync(join(stagingDir, "branches"), { recursive: true });
    mkdirSync(join(stagingDir, "states"), { recursive: true });
    mkdirSync(join(stagingDir, "receipts"), { recursive: true });

    const existingStates = new Map<string, string>();
    const rootStatesDir = join(saveDir, "states");
    if (existsSync(rootStatesDir)) {
      for (const file of readdirSync(rootStatesDir).filter((name) => name.endsWith(".json")).sort()) {
        try {
          const snapshot = readStateSnapshotFile(saveDir, `states/${file}`);
          existingStates.set(`${snapshot.hour}:${digestOf(snapshot.state)}`, `states/${file}`);
        } catch {
          // 损坏的旧状态文件不参与复用，由升级校验报告缺失。
        }
      }
    }
    const expectedNodes: TimelineNodeRecord[] = [];
    for (const node of mapped.nodes) {
      let storedNode: TimelineNodeRecord;
      if (node.kind === "opening") {
        storedNode = { ...node, stateRef: "opening.json" };
      } else {
        const state = mapped.states.get(node.nodeId)!;
        const clone = cloneCampaignState(state);
        const stateDigest = digestOf(clone);
        const reusable = existingStates.get(`${clone.hour}:${stateDigest}`);
        if (reusable) {
          storedNode = { ...node, stateRef: reusable, stateDigest };
        } else {
          const fileName = `H${padHour(clone.hour)}-${stateDigest.slice(0, 16)}.json`;
          const snapshot: StateSnapshotFile = {
            schemaVersion: 1,
            kind: "state",
            campaignId: clone.campaignId,
            hour: clone.hour,
            state: serializeStateForStorage(saveDir, clone),
          };
          writeJsonAtomic(join(stagingDir, "states", fileName), snapshot);
          storedNode = {
            ...node,
            stateRef: `${TIMELINE_STATES_DIR}/${fileName}`,
            stateDigest,
          };
        }
      }
      expectedNodes.push(storedNode);
      writeJsonAtomic(join(stagingDir, "nodes", `${storedNode.nodeId}.json`), storedNode);
    }

    const createdAt = now;
    const mainBranch: TimelineBranchRecord = {
      schemaVersion: 1,
      campaignId: mapped.campaignId,
      branchId: "main",
      name: "正式线",
      forkNodeId: mapped.formalBranch.forkNodeId,
      headNodeId: mapped.formalNodeId,
      revision: 1,
      workspaceDir: "",
      isRoot: true,
      createdAt,
      updatedAt: createdAt,
      createdBy: actorParticipantId,
    };
    writeJsonAtomic(join(stagingDir, "branches", "main.json"), mainBranch);
    const meta: TimelineMeta = {
      schemaVersion: 1,
      format: "timeline-v1",
      campaignId: mapped.campaignId,
      createdAt,
      createdBy: actorParticipantId,
      sourceFormat: "legacy-v1",
      legacyBackupPath: backupRelative,
      upgradeOperationId: operationId,
    };
    writeJsonAtomic(join(stagingDir, "meta.json"), meta);

    const result: UpgradeTimelineResult = {
      status: "upgraded",
      operationId,
      campaignId: mapped.campaignId,
      format: "timeline-v1",
      backupPath: backupRelative,
      formalBranchId: "main",
      formalNodeId: mapped.formalNodeId,
      nodeCount: expectedNodes.length,
      branchCount: 1,
      counts: { nodes: expectedNodes.length, branches: 1 },
    };
    const receipt: TimelineReceipt<UpgradeTimelineResult> = {
      operationId,
      method: "timeline_upgrade",
      actorParticipantId,
      campaignId: mapped.campaignId,
      requestDigest,
      createdAt: createdAt,
      result,
    };
    writeJsonAtomic(join(stagingDir, "receipts", `${operationId}.json`), receipt);
    options.faultInjector?.("upgrade-after-index");

    // 回退后的旧索引可能仍含可复核的分支。只移动到本次备份，失败时还原。
    if (existsSync(finalDir)) {
      renameSync(finalDir, previousIndex);
      archived = true;
    }
    renameSync(stagingDir, finalDir);
    installed = true;
    verifyUpgradedTimeline(saveDir, expectedNodes, mapped.formalNodeId);

    options.faultInjector?.("upgrade-before-pointer-swap");
    const pointer: CurrentPointer = {
      ...pointerBefore,
      schemaVersion: 2,
      formatVersion: 1,
      formalBranchId: "main",
      formalRevision: 1,
      formalNodeId: mapped.formalNodeId,
      activeWorkspace: "",
    };
    writeJsonAtomic(join(saveDir, "current.json"), pointer);
    pointerSwapped = true;
    return result;
  } catch (error) {
    if (!pointerSwapped) {
      if (installed) rmSync(finalDir, { recursive: true, force: true });
      if (archived) renameSync(previousIndex, finalDir);
    }
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError(
      "TIMELINE_STORAGE_ERROR",
      error instanceof Error ? error.message : "旧档升级失败",
    );
  } finally {
    if (existsSync(stagingDir)) rmSync(stagingDir, { recursive: true, force: true });
  }
}

/** 运维回退：用升级前备份覆盖旧档入口，保留新分支资料供复核。 */
export function restoreLegacyBackup(saveDir: string, backupRelativePath: string): void {
  const backupAbs = safeResolve(saveDir, backupRelativePath);
  if (!existsSync(backupAbs)) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "升级备份不存在", {
      backupPath: backupRelativePath,
    });
  }
  for (const item of LEGACY_BACKUP_ITEMS) {
    const source = join(backupAbs, item);
    if (!existsSync(source)) continue;
    const target = join(saveDir, item);
    if (existsSync(target)) rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target, { recursive: true });
  }
}
