import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonFile } from "./io.js";

interface WorkspacePointer {
  schemaVersion?: unknown;
  activeWorkspace?: unknown;
}

function readActiveWorkspace(dir: string): string {
  const pointerPath = join(dir, "current.json");
  if (!existsSync(pointerPath)) return "";
  try {
    const raw = readJsonFile<WorkspacePointer>(pointerPath);
    return raw?.schemaVersion === 2 && typeof raw.activeWorkspace === "string"
      ? raw.activeWorkspace
      : "";
  } catch {
    return "";
  }
}

/** 解析当前生效工作区根目录：旧档或主工作区为存档根，分支工作区为其子目录。 */
export function resolveWorkspaceRoot(dir: string): string {
  const base = resolve(dir);
  const active = readActiveWorkspace(base);
  const root = active ? resolve(base, active) : base;
  if (root !== base && !root.startsWith(base + "/") && !root.startsWith(base + "\\")) {
    return base;
  }
  return root;
}

export function activeWorkspaceRelative(saveDir: string): string {
  return readActiveWorkspace(resolve(saveDir));
}

export function activeWorkspaceRoot(saveDir: string): string {
  return resolveWorkspaceRoot(saveDir);
}

export function workspaceWorkDir(workspaceRoot: string): string {
  return join(workspaceRoot, "work");
}
