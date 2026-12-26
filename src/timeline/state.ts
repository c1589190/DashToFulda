import { existsSync } from "node:fs";
import { join } from "node:path";
import { cloneCampaignState, type CampaignState } from "../model/campaign.js";
import { RuntimeError } from "../runtime/errors.js";
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { hydrateState, serializeStateForStorage } from "../storage/resources.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import type { StateSnapshotFile } from "../storage/types.js";
import { padHour, safeResolve, TIMELINE_STATES_DIR } from "./paths.js";
import type { TimelineNodeRecord } from "./types.js";

export function writeTimelineStateSnapshot(
  saveDir: string,
  state: CampaignState,
  options: { workspaceDir?: string } = {},
): { stateRef: string; stateDigest: string } {
  const clone = cloneCampaignState(state);
  const stateDigest = digestOf(clone);
  const statesDir = options.workspaceDir
    ? `${options.workspaceDir}/states`
    : TIMELINE_STATES_DIR;
  const relativePath = `${statesDir}/H${padHour(clone.hour)}-${stateDigest.slice(0, 16)}.json`;
  const absolutePath = join(saveDir, relativePath);
  const stored = serializeStateForStorage(saveDir, clone);
  const snapshot: StateSnapshotFile = {
    schemaVersion: 1,
    kind: "state",
    campaignId: clone.campaignId,
    hour: clone.hour,
    state: stored,
  };
  if (existsSync(absolutePath)) {
    try {
      const existing = readJsonFile<StateSnapshotFile>(absolutePath);
      const hydrated = hydrateState(saveDir, existing.state);
      if (existing.schemaVersion === 1 && existing.campaignId === clone.campaignId && digestOf(hydrated) === stateDigest) {
        return { stateRef: relativePath, stateDigest };
      }
    } catch {
      // 摘要路径相同但内容损坏时重建。
    }
  }
  writeJsonAtomic(absolutePath, snapshot);
  return { stateRef: relativePath, stateDigest };
}

export function readTimelineStateRef(saveDir: string, stateRef: string): CampaignState {
  if (stateRef.startsWith("history:")) {
    const historyPath = stateRef.slice("history:".length);
    return parseRoundHistory(saveDir, historyPath).stateAfter;
  }
  const path = safeResolve(saveDir, stateRef);
  if (!existsSync(path)) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线状态快照不存在", {
      path: stateRef,
    });
  }
  let snapshot: StateSnapshotFile;
  try {
    snapshot = readJsonFile<StateSnapshotFile>(path);
  } catch {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线状态快照无法解析", {
      path: stateRef,
    });
  }
  if (!snapshot || snapshot.schemaVersion !== 1 || !snapshot.state) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线状态快照字段无效", {
      path: stateRef,
    });
  }
  try {
    return hydrateState(saveDir, snapshot.state);
  } catch {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线状态资源缺失或摘要不一致", {
      path: stateRef,
    });
  }
}

export function readNodeState(
  saveDir: string,
  node: TimelineNodeRecord,
): CampaignState {
  let state: CampaignState;
  try {
    state = readTimelineStateRef(saveDir, node.stateRef);
  } catch (error) {
    if (error instanceof RuntimeError && error.code === "TIMELINE_SNAPSHOT_MISSING") {
      throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", error.message, {
        ...(error.details ?? {}),
        nodeId: node.nodeId,
        hour: node.hour,
      });
    }
    throw error;
  }
  if (
    state.campaignId !== node.campaignId ||
    state.hour !== node.hour ||
    digestOf(state) !== node.stateDigest
  ) {
    throw new RuntimeError("TIMELINE_SNAPSHOT_MISSING", "时间线节点状态与摘要不一致", {
      nodeId: node.nodeId,
      hour: node.hour,
      path: node.stateRef,
    });
  }
  return cloneCampaignState(state);
}
