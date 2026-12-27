import { existsSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { RuntimeError } from "../runtime/errors.js";
import {
  parseRoundHistory,
  readCurrentPointer,
} from "../storage/campaign-store.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import type { CurrentPointer } from "../storage/types.js";
import { mapLegacyTimeline } from "./legacy.js";
import {
  assertSafeId,
  BRANCHES_DIR,
  NODES_DIR,
  REPLAYS_DIR,
  safeResolve,
  TIMELINE_META,
  timelineBranchPath,
  timelineNodePath,
  timelineReceiptPath,
  timelineReplayPath,
} from "./paths.js";
import { readNodeState } from "./state.js";
import type {
  BranchSummary,
  NodeSummary,
  ReplayRecord,
  TimelineBranchRecord,
  TimelineMeta,
  TimelineNodeRecord,
  TimelineReceipt,
} from "./types.js";

export interface TimelineView {
  upgraded: boolean;
  campaignId: string;
  pointer: CurrentPointer;
  nodes: Map<string, TimelineNodeRecord>;
  branches: Map<string, TimelineBranchRecord>;
  formalBranchId: string;
  formalNodeId: string;
  formalBranch: TimelineBranchRecord;
  meta?: TimelineMeta;
  legacyStates?: Map<string, CampaignState>;
}

function readJsonDirectory<T>(dir: string, label: string): Map<string, T> {
  if (!existsSync(dir)) return new Map();
  const output = new Map<string, T>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const value = readJsonFile<T>(join(dir, entry.name));
      output.set(entry.name.slice(0, -5), value);
    } catch {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", `${label}无法解析`, {
        path: `${dir}/${entry.name}`,
      });
    }
  }
  return output;
}

function validateNodeRecord(node: TimelineNodeRecord, campaignId: string): void {
  if (
    !node ||
    node.schemaVersion !== 1 ||
    node.campaignId !== campaignId ||
    typeof node.nodeId !== "string" ||
    (node.parentId !== null && typeof node.parentId !== "string") ||
    typeof node.hour !== "number" ||
    !["opening", "round", "correction"].includes(node.kind) ||
    typeof node.stateRef !== "string" ||
    typeof node.stateDigest !== "string" ||
    typeof node.createdAt !== "string"
  ) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线节点字段无效");
  }
}

export function readTimelineView(saveDir: string, readOnly: boolean | 'project' = false): TimelineView {
  const pointer = readCurrentPointer(saveDir);
  if (pointer.schemaVersion === 1) {
    const mapped = mapLegacyTimeline(saveDir);
    const branches = new Map<string, TimelineBranchRecord>([[mapped.formalBranchId, mapped.formalBranch]]);
    const nodes = new Map(mapped.nodes.map((node) => [node.nodeId, node]));
    return {
      upgraded: false,
      campaignId: mapped.campaignId,
      pointer,
      nodes,
      branches,
      formalBranchId: mapped.formalBranchId,
      formalNodeId: mapped.formalNodeId,
      formalBranch: mapped.formalBranch,
      legacyStates: mapped.states,
    };
  }
  const metaPath = safeResolve(saveDir, TIMELINE_META);
  if (!existsSync(metaPath)) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线索引缺少元数据");
  }
  let meta: TimelineMeta;
  try {
    meta = readJsonFile<TimelineMeta>(metaPath);
  } catch {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线元数据无法解析");
  }
  if (
    !meta ||
    meta.schemaVersion !== 1 ||
    meta.format !== "timeline-v1" ||
    meta.campaignId !== pointer.campaignId
  ) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线元数据字段无效");
  }
  const rawNodes = readJsonDirectory<TimelineNodeRecord>(join(saveDir, NODES_DIR), "时间线节点");
  const nodes = new Map<string, TimelineNodeRecord>();
  for (const [fileName, node] of rawNodes) {
    validateNodeRecord(node, pointer.campaignId);
    if (node.nodeId !== fileName) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线节点文件名与编号不一致", {
        nodeId: fileName,
      });
    }
    nodes.set(node.nodeId, node);
  }
  const rawBranches = readJsonDirectory<TimelineBranchRecord>(
    join(saveDir, BRANCHES_DIR),
    "时间线分支",
  );
  const branches = new Map<string, TimelineBranchRecord>();
  for (const [fileName, branch] of rawBranches) {
    if (
      !branch ||
      branch.schemaVersion !== 1 ||
      branch.campaignId !== pointer.campaignId ||
      branch.branchId !== fileName ||
      typeof branch.headNodeId !== "string" ||
      typeof branch.forkNodeId !== "string" ||
      typeof branch.revision !== "number" ||
      typeof branch.workspaceDir !== "string"
    ) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线分支字段无效", {
        branchId: fileName,
      });
    }
    branches.set(branch.branchId, branch);
  }
  const formalBranchId = pointer.formalBranchId!;
  const formalNodeId = pointer.formalNodeId!;
  const storedFormal = branches.get(formalBranchId);
  if (!storedFormal) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "正式分支不存在", {
      branchId: formalBranchId,
    });
  }
  if (!nodes.has(formalNodeId)) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "正式头节点不存在", {
      nodeId: formalNodeId,
    });
  }
  let formalBranch = storedFormal;
  const expectedRevision = pointer.formalRevision ?? storedFormal.revision;
  if (
    storedFormal.headNodeId !== formalNodeId ||
    storedFormal.revision !== expectedRevision
  ) {
    if (readOnly === true) throw new RuntimeError('TIMELINE_STORAGE_ERROR','正式分支头待恢复');
    formalBranch = {
      ...storedFormal,
      headNodeId: formalNodeId,
      revision: expectedRevision,
    };
    branches.set(formalBranchId, formalBranch);
    // 正式指针是唯一提交入口；修复崩溃导致的派生分支头滞后。
    // 查看投影仅在内存跟随已提交指针，不代替恢复操作。
    if (!readOnly) writeJsonAtomic(timelineBranchPath(saveDir, formalBranchId), formalBranch);
  }
  return {
    upgraded: true,
    campaignId: pointer.campaignId,
    pointer,
    nodes,
    branches,
    formalBranchId,
    formalNodeId,
    formalBranch,
    meta,
  };
}

export function requireUpgraded(view: TimelineView): void {
  if (!view.upgraded) {
    throw new RuntimeError("TIMELINE_NOT_UPGRADED", "旧档须先显式升级为时间线格式", {
      allowedActions: ["upgradeTimeline"],
    });
  }
}

export function nodeStateForView(
  saveDir: string,
  view: TimelineView,
  node: TimelineNodeRecord,
): CampaignState {
  if (!view.upgraded && view.legacyStates) {
    const state = view.legacyStates.get(node.nodeId);
    if (!state) {
      throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "旧档映射节点状态缺失", {
        nodeId: node.nodeId,
        hour: node.hour,
      });
    }
    return cloneCampaignState(state);
  }
  return readNodeState(saveDir, node);
}

export function nodeHistory(node: TimelineNodeRecord) {
  if (!node.historyRef) return undefined;
  return node.historyRef;
}

export function lineage(view: TimelineView, headNodeId: string): TimelineNodeRecord[] {
  const output: TimelineNodeRecord[] = [];
  const seen = new Set<string>();
  let cursor: string | null | undefined = headNodeId;
  while (cursor) {
    if (seen.has(cursor)) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "节点父链成环", { nodeId: cursor });
    }
    seen.add(cursor);
    const node = view.nodes.get(cursor);
    if (!node) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "节点父链断裂", { nodeId: cursor });
    }
    if (node.campaignId !== view.campaignId) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "节点跨战局引用", { nodeId: cursor });
    }
    output.push(node);
    cursor = node.parentId;
  }
  return output.reverse();
}

export function branchLineage(view: TimelineView, branch: TimelineBranchRecord): TimelineNodeRecord[] {
  return lineage(view, branch.headNodeId);
}

export function branchContainsNode(view: TimelineView, branch: TimelineBranchRecord, nodeId: string): boolean {
  return branchLineage(view, branch).some((node) => node.nodeId === nodeId);
}

export function nodeBranchIds(view: TimelineView): Map<string, string[]> {
  const output = new Map<string, string[]>();
  for (const branch of view.branches.values()) {
    for (const node of branchLineage(view, branch)) {
      const list = output.get(node.nodeId) ?? [];
      list.push(branch.branchId);
      output.set(node.nodeId, list);
    }
  }
  for (const [nodeId, list] of output) output.set(nodeId, list.sort());
  return output;
}

function nodeHistoryMeta(saveDir: string, node: TimelineNodeRecord) {
  if (!node.historyRef) return undefined;
  try {
    const history = parseRoundHistory(saveDir, node.historyRef);
    return {
      historyDigest: history.digest,
      trialId: history.trialId,
      ordersDigest: history.ordersDigest,
      reconDigest: history.reconDigest,
      orderTextPresent: Object.values(history.frozenOrders.decisions).every(
        (decision) => decision.text !== undefined && decision.text.trim().length > 0,
      ),
      reportIds: (history.r1?.reports ?? []).map((report) => report.reportId),
    };
  } catch {
    return undefined;
  }
}

export function buildNodeSummary(
  saveDir: string,
  view: TimelineView,
  node: TimelineNodeRecord,
  options: { branchIds?: Map<string, string[]> } = {},
): NodeSummary {
  const membership = options.branchIds ?? nodeBranchIds(view);
  const branchIds = membership.get(node.nodeId) ?? [];
  const formalLineage = new Set(
    branchLineage(view, view.formalBranch).map((item) => item.nodeId),
  );
  const isFormalHead = node.nodeId === view.formalNodeId;
  const history = nodeHistoryMeta(saveDir, node);
  const isBranchHead = [...view.branches.values()].some(
    (branch) => branch.headNodeId === node.nodeId && branch.branchId !== view.formalBranchId,
  );
  const availableActions = ["getNode", "fork", "compare"];
  if (isBranchHead) {
    availableActions.push("previewCorrection", "applyCorrection", "startReplay", "activate");
  }
  if (!view.upgraded) availableActions.push("upgradeTimeline");
  const correction = node.correction
    ? structuredClone(node.correction)
    : undefined;
  return {
    campaignId: node.campaignId,
    nodeId: node.nodeId,
    parentId: node.parentId,
    hour: node.hour,
    kind: node.kind,
    label: node.label ?? `${node.kind === "correction" ? `H+${node.hour} 修正` : `H+${node.hour}`}`,
    stateDigest: node.stateDigest,
    isFormalHead,
    isFormalLineage: formalLineage.has(node.nodeId),
    branchIds,
    ...(history?.historyDigest ? { historyDigest: history.historyDigest } : {}),
    ...(node.sourceRoundId ? { sourceRoundId: node.sourceRoundId } : {}),
    ...(node.sourceHistoryDigest ? { sourceHistoryDigest: node.sourceHistoryDigest } : {}),
    ...(node.sourceTrialId ?? history?.trialId
      ? { sourceTrialId: node.sourceTrialId ?? history!.trialId }
      : {}),
    ...(node.sourceOrdersDigest ?? history?.ordersDigest
      ? { sourceOrdersDigest: node.sourceOrdersDigest ?? history!.ordersDigest }
      : {}),
    ...(history?.reconDigest ? { reconDigest: history.reconDigest } : {}),
    ...(correction ? { correction } : {}),
    ...(node.replayId ? { replayId: node.replayId } : {}),
    ...(node.replayStepIndex !== undefined ? { replayStepIndex: node.replayStepIndex } : {}),
    ...(history && history.orderTextPresent !== undefined
      ? { orderTextPresent: history.orderTextPresent }
      : {}),
    createdAt: node.createdAt,
    createdBy: node.createdBy,
    availableActions,
  };
}

export function buildBranchSummary(
  saveDir: string,
  view: TimelineView,
  branch: TimelineBranchRecord,
  options: { activeReplayId?: string } = {},
): BranchSummary {
  const head = view.nodes.get(branch.headNodeId);
  if (!head) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "分支头节点不存在", {
      branchId: branch.branchId,
      nodeId: branch.headNodeId,
    });
  }
  void saveDir;
  return {
    branchId: branch.branchId,
    ...(branch.name ? { name: branch.name } : {}),
    forkNodeId: branch.forkNodeId,
    headNodeId: branch.headNodeId,
    headHour: head.hour,
    headKind: head.kind,
    headStateDigest: head.stateDigest,
    revision: branch.revision,
    isFormal: branch.branchId === view.formalBranchId,
    workspaceVersion: `${branch.branchId}@${branch.revision}`,
    ...(options.activeReplayId ? { activeReplayId: options.activeReplayId } : {}),
    createdAt: branch.createdAt,
    updatedAt: branch.updatedAt,
    ...(branch.supersededAt ? { supersededAt: branch.supersededAt } : {}),
    ...(branch.supersededByNodeId ? { supersededByNodeId: branch.supersededByNodeId } : {}),
  };
}

export function writeNodeRecord(saveDir: string, node: TimelineNodeRecord): void {
  const path = timelineNodePath(saveDir, node.nodeId);
  if (existsSync(path)) {
    const existing = readJsonFile<TimelineNodeRecord>(path);
    if (
      existing.nodeId === node.nodeId &&
      existing.parentId === node.parentId &&
      existing.hour === node.hour &&
      existing.kind === node.kind &&
      existing.stateDigest === node.stateDigest &&
      existing.campaignId === node.campaignId
    ) {
      return;
    }
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线节点已存在且内容不同", {
      nodeId: node.nodeId,
    });
  }
  writeJsonAtomic(path, node);
}

export function writeBranchRecord(saveDir: string, branch: TimelineBranchRecord): void {
  writeJsonAtomic(timelineBranchPath(saveDir, branch.branchId), branch);
}

export function writeReplayRecord(saveDir: string, replay: ReplayRecord): void {
  writeJsonAtomic(timelineReplayPath(saveDir, replay.replayId), replay);
}

export function readReplayRecord(saveDir: string, replayId: string): ReplayRecord {
  assertSafeId(replayId, "重推任务编号");
  const path = timelineReplayPath(saveDir, replayId);
  if (!existsSync(path)) {
    throw new RuntimeError("UNKNOWN_REPLAY", "重推任务不存在", { replayId });
  }
  let record: ReplayRecord;
  try {
    record = readJsonFile<ReplayRecord>(path);
  } catch {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推任务记录无法解析", { replayId });
  }
  if (!record || record.schemaVersion !== 1 || record.replayId !== replayId) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "重推任务记录字段无效", { replayId });
  }
  return record;
}

export function readTimelineReceipt<T = unknown>(
  saveDir: string,
  operationId: string,
): TimelineReceipt<T> | undefined {
  assertSafeId(operationId, "操作编号");
  const path = timelineReceiptPath(saveDir, operationId);
  if (!existsSync(path)) return undefined;
  try {
    return readJsonFile<TimelineReceipt<T>>(path);
  } catch {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线操作收据无法解析", { operationId });
  }
}

export function writeTimelineReceipt<T>(
  saveDir: string,
  receipt: TimelineReceipt<T>,
): void {
  assertSafeId(receipt.operationId, "操作编号");
  writeJsonAtomic(timelineReceiptPath(saveDir, receipt.operationId), receipt);
}

export function listBranchesWithReplays(saveDir: string): ReplayRecord[] {
  const dir = join(saveDir, REPLAYS_DIR);
  if (!existsSync(dir)) return [];
  const output: ReplayRecord[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    try {
      const replay = readJsonFile<ReplayRecord>(join(dir, entry));
      if (replay?.schemaVersion === 1 && typeof replay.replayId === "string") output.push(replay);
    } catch {
      // 损坏任务由按编号读取路径报告。
    }
  }
  return output.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function activeReplayForBranch(saveDir: string, branchId: string): ReplayRecord | undefined {
  return listBranchesWithReplays(saveDir).find(
    (replay) =>
      replay.targetBranchId === branchId &&
      (replay.status === "running" || replay.status === "paused"),
  );
}

export function assertBranchWorkspaceAvailable(saveDir: string, branchId: string): void {
  const workspaceRel = `branches/${branchId}`;
  const abs = safeResolve(saveDir, workspaceRel);
  if (existsSync(abs)) rmSync(abs, { recursive: true, force: true });
  mkdirSync(dirname(abs), { recursive: true });
}

export function mutateBranchRecord(
  saveDir: string,
  branch: TimelineBranchRecord,
  mutate: (draft: TimelineBranchRecord) => void,
  now: string,
): TimelineBranchRecord {
  const next = structuredClone(branch);
  mutate(next);
  next.updatedAt = now;
  next.revision = branch.revision + 1;
  writeBranchRecord(saveDir, next);
  return next;
}

export function validateBranchParentChain(view: TimelineView, branch: TimelineBranchRecord): void {
  branchLineage(view, branch);
}
