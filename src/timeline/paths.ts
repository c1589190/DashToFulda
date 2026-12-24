import { join, resolve, sep } from "node:path";
import { RuntimeError } from "../runtime/errors.js";

export const TIMELINE_DIR = "timeline";
export const NODES_DIR = `${TIMELINE_DIR}/nodes`;
export const BRANCHES_DIR = `${TIMELINE_DIR}/branches`;
export const TIMELINE_STATES_DIR = `${TIMELINE_DIR}/states`;
export const REPLAYS_DIR = `${TIMELINE_DIR}/replays`;
export const TIMELINE_RECEIPTS_DIR = `${TIMELINE_DIR}/receipts`;
export const TIMELINE_META = `${TIMELINE_DIR}/meta.json`;
// 升级会原子替换整个 timeline 目录，锁必须留在稳定的战局根目录。
export const TIMELINE_LOCK = '.timeline-write.lock';
export const FORMAL_LOCK = '.campaign-formal.lock';

const SAFE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export function padHour(hour: number): string {
  return String(hour).padStart(3, "0");
}

export function assertSafeId(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !SAFE_ID.test(value) ||
    value.includes("..") ||
    value.startsWith(".") ||
    value.endsWith(".")
  ) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", `${label} 无效`);
  }
  return value;
}

export function safeResolve(root: string, relativePath: string): string {
  if (
    !relativePath ||
    relativePath.startsWith("/") ||
    relativePath.includes("\\") ||
    relativePath.split("/").includes("..")
  ) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线路径必须为安全相对路径");
  }
  const base = resolve(root);
  const target = resolve(root, relativePath);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new RuntimeError("TIMELINE_STORAGE_ERROR", "时间线路径越界");
  }
  return target;
}

export function timelineNodePath(saveDir: string, nodeId: string): string {
  return join(saveDir, NODES_DIR, `${assertSafeId(nodeId, "节点编号")}.json`);
}

export function timelineBranchPath(saveDir: string, branchId: string): string {
  return join(saveDir, BRANCHES_DIR, `${assertSafeId(branchId, "分支编号")}.json`);
}

export function timelineReplayPath(saveDir: string, replayId: string): string {
  return join(saveDir, REPLAYS_DIR, `${assertSafeId(replayId, "重推任务编号")}.json`);
}

export function timelineReceiptPath(saveDir: string, operationId: string): string {
  return join(saveDir, TIMELINE_RECEIPTS_DIR, `${assertSafeId(operationId, "操作编号")}.json`);
}

export function branchWorkspaceRelative(branch: { workspaceDir: string }): string {
  return branch.workspaceDir || "";
}

export function branchWorkspaceAbs(
  saveDir: string,
  branch: { workspaceDir: string },
): string {
  return branch.workspaceDir ? safeResolve(saveDir, branch.workspaceDir) : resolve(saveDir);
}

export function branchReplayInputPath(
  saveDir: string,
  branch: { workspaceDir: string },
  replayId: string,
  stepIndex: number,
): string {
  const root = branchWorkspaceAbs(saveDir, branch);
  return join(
    root,
    "replay-inputs",
    `${assertSafeId(replayId, "重推任务编号")}-step-${stepIndex}.json`,
  );
}
