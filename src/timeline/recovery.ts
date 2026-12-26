import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { readJsonFile } from "../storage/io.js";
import { findReconRecovery } from "../storage/recon-store.js";
import type { CurrentPointer } from "../storage/types.js";
import type { ReplayRecord, TimelineBranchRecord, TimelineNodeRecord } from "./types.js";
import { BRANCHES_DIR, NODES_DIR, REPLAYS_DIR, TIMELINE_DIR } from "./paths.js";

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const output: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) output.push(full);
    }
  };
  walk(dir);
  return output;
}

function collectJson<T>(dir: string): T[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .flatMap((file) => {
      try {
        return [readJsonFile<T>(join(dir, file))];
      } catch {
        return [];
      }
    });
}

export interface TimelineRecoveryReport {
  orphanFiles: string[];
  tempFiles: string[];
  referencedPaths: string[];
}

/** 遍历全部保留分支，找出未引用节点/状态/历史/试算/侦察节点与临时文件。 */
export function findTimelineRecovery(
  saveDir: string,
  pointer: CurrentPointer,
): TimelineRecoveryReport {
  if (pointer.schemaVersion !== 2) {
    return { orphanFiles: [], tempFiles: [], referencedPaths: [] };
  }
  const nodes = collectJson<TimelineNodeRecord>(join(saveDir, NODES_DIR));
  const nodeById = new Map(nodes.map((node) => [node.nodeId, node]));
  const branches = collectJson<TimelineBranchRecord>(join(saveDir, BRANCHES_DIR));
  const replays = collectJson<ReplayRecord>(join(saveDir, REPLAYS_DIR));
  const referencedPaths = new Set<string>();
  const reachableNodes = new Set<string>();
  const referencedTrials = new Set<string>();
  const replayIds = new Set(replays.map((replay) => replay.replayId));
  const toSaveRelative = (full: string): string =>
    relative(join(saveDir), full).split(sep).join("/");

  for (const branch of branches) {
    let cursor: string | null | undefined = branch.headNodeId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = nodeById.get(cursor);
      if (!node) break;
      reachableNodes.add(node.nodeId);
      referencedPaths.add(node.stateRef);
      if (node.historyRef) referencedPaths.add(node.historyRef);
      if (node.reconRef) referencedPaths.add(node.reconRef);
      cursor = node.parentId;
    }
  }
  for (const replay of replays) {
    for (const step of replay.steps) {
      if (step.trialId) referencedTrials.add(step.trialId);
      if (step.nodeId) {
        reachableNodes.add(step.nodeId);
        const node = nodeById.get(step.nodeId);
        if (node) {
          referencedPaths.add(node.stateRef);
          if (node.historyRef) referencedPaths.add(node.historyRef);
        }
      }
    }
  }
  for (const node of nodes) {
    if (node.kind === "opening") referencedPaths.add(node.stateRef);
  }

  const orphanFiles = new Set<string>();
  const tempFiles = new Set<string>();

  for (const file of listFiles(join(saveDir, TIMELINE_DIR))) {
    const rel = toSaveRelative(file);
    if (rel.startsWith(`${NODES_DIR}/`) && rel.endsWith(".json")) {
      const nodeId = rel.slice(`${NODES_DIR}/`.length, -5);
      if (!reachableNodes.has(nodeId)) orphanFiles.add(rel);
      continue;
    }
    if (rel.startsWith(`${TIMELINE_DIR}/states/`) && rel.endsWith(".json")) {
      if (!referencedPaths.has(rel)) orphanFiles.add(rel);
      continue;
    }
    if (rel.startsWith(`${REPLAYS_DIR}/`) && rel.endsWith(".json")) continue;
    if (rel.startsWith(`${BRANCHES_DIR}/`) && rel.endsWith(".json")) continue;
    if (rel.startsWith(`${TIMELINE_DIR}/receipts/`) || rel === `${TIMELINE_DIR}/meta.json`) continue;
    if (file.split("/").pop()?.startsWith(".") && file.endsWith(".tmp")) tempFiles.add(rel);
  }

  for (const branch of branches) {
    const isMainRoot = !branch.workspaceDir;
    const workspaceRoot = branch.workspaceDir ? join(saveDir, branch.workspaceDir) : saveDir;
    if (!existsSync(workspaceRoot)) continue;
    const prefix = relative(saveDir, workspaceRoot).split(sep).join("/");
    const roundsDir = join(workspaceRoot, "work", "rounds");
    if (existsSync(roundsDir)) {
      for (const entry of readdirSync(roundsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^H\d+\.json$/.test(entry.name)) continue;
        try {
          const round = readJsonFile<{ trials?: Array<{ trialId?: string }> }>(join(roundsDir, entry.name));
          for (const trial of round.trials ?? []) if (trial.trialId) referencedTrials.add(trial.trialId);
        } catch {
          // 无效工作稿由读取路径报告。
        }
      }
    }
    const scanRoot = isMainRoot ? join(workspaceRoot, "work") : workspaceRoot;
    for (const file of listFiles(scanRoot)) {
      const inside = isMainRoot
        ? `work/${relative(scanRoot, file).split(sep).join("/")}`
        : relative(workspaceRoot, file).split(sep).join("/");
      const rel = prefix ? `${prefix}/${inside}` : inside;
      if (!isMainRoot && inside.startsWith("states/") && inside.endsWith(".json")) {
        if (!referencedPaths.has(rel)) orphanFiles.add(rel);
        continue;
      }
      if (!isMainRoot && inside.startsWith("history/") && inside.endsWith(".json")) {
        if (!referencedPaths.has(rel)) orphanFiles.add(rel);
        continue;
      }
      if (inside.includes("/trials/") && inside.endsWith(".json")) {
        const trialId = inside.split("/trials/")[1]!.slice(0, -5);
        if (!referencedTrials.has(trialId)) orphanFiles.add(rel);
        continue;
      }
      if (inside.startsWith("replay-inputs/") && inside.endsWith(".json")) {
        const name = inside.slice("replay-inputs/".length, -5);
        const replayId = name.replace(/-step-\d+$/, "");
        if (!replayIds.has(replayId)) orphanFiles.add(rel);
        continue;
      }
      if (file.split("/").pop()?.startsWith(".") && file.endsWith(".tmp")) tempFiles.add(rel);
    }
    const recon = findReconRecovery(saveDir, { workspaceRoot });
    for (const file of recon.orphanFiles) orphanFiles.add(file);
    for (const file of recon.tempFiles) tempFiles.add(file);
  }

  // 工作稿内的试算编号在第二遍过滤时生效，避免把有效试算判为孤立。
  const finalOrphans = [...orphanFiles].filter((file) => {
    if (!file.includes("/trials/")) return true;
    const name = file.slice(file.lastIndexOf("/") + 1, -5);
    return !referencedTrials.has(name);
  });
  const referencedRoot = [...referencedPaths].filter(
    (path) => path.startsWith("states/") || path.startsWith("history/"),
  );
  return {
    orphanFiles: [...new Set(finalOrphans)].sort(),
    tempFiles: [...tempFiles].sort(),
    referencedPaths: referencedRoot.sort(),
  };
}
