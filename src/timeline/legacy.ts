import { existsSync } from "node:fs";
import { join } from "node:path";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { RuntimeError } from "../runtime/errors.js";
import {
  parseRoundHistory,
  readCurrentPointer,
  readStateSnapshotFile,
} from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import type { CurrentPointer } from "../storage/types.js";
import type { TimelineBranchRecord, TimelineNodeRecord } from "./types.js";

export interface LegacyMappedTimeline {
  campaignId: string;
  pointer: CurrentPointer;
  nodes: TimelineNodeRecord[];
  states: Map<string, CampaignState>;
  formalBranch: TimelineBranchRecord;
  formalBranchId: string;
  formalNodeId: string;
}

export function legacyNodeId(
  campaignId: string,
  kind: TimelineNodeRecord["kind"],
  parentId: string | null,
  hour: number,
  stateDigest: string,
  historyDigest?: string,
): string {
  const hash = digestOf({
    campaignId,
    kind,
    parentId,
    hour,
    stateDigest,
    ...(historyDigest ? { historyDigest } : {}),
  });
  return `node-${hash.slice(0, 16)}`;
}

function snapshotState(saveDir: string, relativePath: string, context: Record<string, unknown>): CampaignState {
  if (!existsSync(join(saveDir, relativePath))) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线状态快照不存在", {
      path: relativePath,
      ...context,
    });
  }
  try {
    return readStateSnapshotFile(saveDir, relativePath).state;
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线状态快照无法读取", {
      path: relativePath,
      ...context,
    });
  }
}

/** 将旧版线性存档只读映射为单线节点，不写任何文件。 */
export function mapLegacyTimeline(saveDir: string): LegacyMappedTimeline {
  let pointer: CurrentPointer;
  try {
    pointer = readCurrentPointer(saveDir);
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "旧档当前指针无效");
  }
  if (pointer.schemaVersion !== 1) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "当前存档不是线性旧档");
  }
  const campaignId = pointer.campaignId;
  const openingState = snapshotState(saveDir, "opening.json", {
    hour: pointer.hour,
  });
  if (openingState.campaignId !== campaignId) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "开局快照与战局身份不一致", {
      path: "opening.json",
    });
  }
  const openingHour = openingState.hour;
  const openingDigest = digestOf(openingState);
  const openingNodeId = legacyNodeId(campaignId, "opening", null, openingHour, openingDigest);
  const openingNode: TimelineNodeRecord = {
    schemaVersion: 1,
    campaignId,
    nodeId: openingNodeId,
    parentId: null,
    hour: openingHour,
    kind: "opening",
    label: `H+${openingHour} 开局`,
    stateRef: "opening.json",
    stateDigest: openingDigest,
    createdAt: "1970-01-01T00:00:00.000Z",
    createdBy: "legacy",
  };
  const nodes: TimelineNodeRecord[] = [openingNode];
  const states = new Map<string, CampaignState>([[openingNodeId, cloneCampaignState(openingState)]]);
  let parentId: string | null = openingNodeId;
  for (const [index, historyPath] of pointer.historyPaths.entries()) {
    if (!existsSync(join(saveDir, historyPath))) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "旧档轮次历史文件缺失", {
        path: historyPath,
        historyIndex: index,
      });
    }
    let history;
    try {
      history = parseRoundHistory(saveDir, historyPath);
    } catch (error) {
      throw new RuntimeError(
        "TIMELINE_STORAGE_ERROR",
        error instanceof Error ? error.message : "旧档轮次历史无效",
        { path: historyPath, historyIndex: index },
      );
    }
    if (history.campaignId !== campaignId) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "轮次历史跨战局引用", {
        path: historyPath,
        campaignId: history.campaignId,
      });
    }
    const stateAfter = history.stateAfter;
    if (stateAfter.campaignId !== campaignId || stateAfter.hour !== history.closingHour) {
      throw new RuntimeError("TIMELINE_STORAGE_ERROR", "轮次历史期末状态与时钟不一致", {
        path: historyPath,
        hour: history.closingHour,
      });
    }
    const stateDigest = digestOf(stateAfter);
    const nodeId = legacyNodeId(
      campaignId,
      "round",
      parentId,
      history.closingHour,
      stateDigest,
      history.digest,
    );
    const node: TimelineNodeRecord = {
      schemaVersion: 1,
      campaignId,
      nodeId,
      parentId,
      hour: history.closingHour,
      kind: "round",
      label: `H+${history.closingHour}`,
      stateRef: `history:${historyPath}`,
      stateDigest,
      historyRef: historyPath,
      createdAt: history.committedAt,
      createdBy: history.signature.signerId,
    };
    nodes.push(node);
    states.set(nodeId, cloneCampaignState(stateAfter));
    parentId = nodeId;
  }
  const headNode = nodes[nodes.length - 1]!;
  if (!existsSync(join(saveDir, pointer.statePath))) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "正式状态快照不存在", {
      path: pointer.statePath,
      nodeId: headNode.nodeId,
      hour: pointer.hour,
    });
  }
  let pointerState: CampaignState;
  try {
    pointerState = readStateSnapshotFile(saveDir, pointer.statePath).state;
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "正式状态快照无法读取", {
      path: pointer.statePath,
      nodeId: headNode.nodeId,
      hour: pointer.hour,
    });
  }
  if (
    pointerState.campaignId !== campaignId ||
    pointerState.hour !== pointer.hour ||
    digestOf(pointerState) !== headNode.stateDigest
  ) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "正式状态快照与历史链不一致", {
      path: pointer.statePath,
      nodeId: headNode.nodeId,
      hour: pointer.hour,
    });
  }
  const createdAt = headNode.createdAt;
  const formalBranch: TimelineBranchRecord = {
    schemaVersion: 1,
    campaignId,
    branchId: "main",
    name: "正式线",
    forkNodeId: openingNodeId,
    headNodeId: headNode.nodeId,
    revision: 1,
    workspaceDir: "",
    isRoot: true,
    createdAt,
    updatedAt: createdAt,
    createdBy: "legacy",
  };
  return {
    campaignId,
    pointer,
    nodes,
    states,
    formalBranch,
    formalBranchId: "main",
    formalNodeId: headNode.nodeId,
  };
}
