import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { Logger } from "../logging/logger.js";
import { readJsonFile, writeJsonAtomic } from "./io.js";
import { resolveWorkspaceRoot } from "./workspace.js";
import { hydrateState, serializeStateForStorage } from './resources.js';
import { verifyReconPublication } from "../reconnaissance/sign.js";
import {
  ReconError,
  type ReconPublication,
} from "../reconnaissance/types.js";

export type ReconFaultStage = "after-recon-node" | "before-recon-pointer-swap";

export interface ReconPointer {
  schemaVersion: 1;
  campaignId: string;
  openingHour: number;
  digest: string;
  nodePath: string;
  publishedAt: string;
}

export interface PublishedRecon {
  pointer: ReconPointer;
  publication: ReconPublication;
}

export interface PublishReconOptions {
  saveDir: string;
  publication: ReconPublication;
  logger?: Logger;
  faultInjector?: (stage: ReconFaultStage) => void;
  /** 分支等独立工作区根目录；省略时按正式入口解析当前工作区。 */
  workspaceRoot?: string;
}

export interface PublishReconOutcome {
  status: "published" | "duplicate";
  pointer: ReconPointer;
  publication: ReconPublication;
}

export function storedRecon(saveDir: string, publication: ReconPublication): ReconPublication {
  const { result } = publication;
  return { ...publication, result: { ...result, stateAfter: serializeStateForStorage(saveDir, result.stateAfter) } };
}

const RECON_DIR = "recon";
const NODES_DIR = "recon/nodes";

function padHour(hour: number): string {
  return String(hour).padStart(3, "0");
}

function pointerRelativePath(openingHour: number): string {
  return `${RECON_DIR}/H${padHour(openingHour)}.json`;
}

function safeResolve(root: string, relativePath: string): string {
  if (relativePath.startsWith("/") || relativePath.includes("\\")) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察存档路径必须为相对路径");
  }
  const base = resolve(root);
  const target = resolve(root, relativePath);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察存档路径越界");
  }
  return target;
}

function workspaceRootFor(saveDir: string, workspaceRoot?: string): string {
  return workspaceRoot ? resolve(workspaceRoot) : resolveWorkspaceRoot(saveDir);
}

function readPointer(workspaceRoot: string, openingHour: number): ReconPointer | null {
  const path = safeResolve(workspaceRoot, pointerRelativePath(openingHour));
  if (!existsSync(path)) return null;
  let raw: Partial<ReconPointer>;
  try {
    raw = readJsonFile<Partial<ReconPointer>>(path);
  } catch {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布指针无法解析");
  }
  if (
    !raw ||
    raw.schemaVersion !== 1 ||
    typeof raw.campaignId !== "string" ||
    typeof raw.openingHour !== "number" ||
    raw.openingHour !== openingHour ||
    typeof raw.digest !== "string" ||
    typeof raw.nodePath !== "string" ||
    typeof raw.publishedAt !== "string"
  ) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布指针字段无效");
  }
  return raw as ReconPointer;
}

function readNode(saveDir: string, workspaceRoot: string, relativePath: string): ReconPublication {
  const path = safeResolve(workspaceRoot, relativePath);
  if (!existsSync(path)) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布节点不存在");
  }
  let wrapper: { schemaVersion?: number; kind?: string; publication?: ReconPublication };
  try {
    wrapper = readJsonFile<{
      schemaVersion?: number;
      kind?: string;
      publication?: ReconPublication;
    }>(path);
  } catch {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布节点无法解析");
  }
  if (
    !wrapper ||
    wrapper.schemaVersion !== 1 ||
    wrapper.kind !== "recon-publication" ||
    !wrapper.publication
  ) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布节点结构无效");
  }
  const { result } = wrapper.publication;
  result.stateAfter = hydrateState(saveDir, result.stateAfter);
  verifyReconPublication(wrapper.publication);
  return wrapper.publication;
}

export function loadPublishedRecon(
  saveDir: string,
  openingHour: number,
  options: { workspaceRoot?: string } = {},
): PublishedRecon | null {
  const workspaceRoot = workspaceRootFor(saveDir, options.workspaceRoot);
  const pointer = readPointer(workspaceRoot, openingHour);
  if (!pointer) return null;
  const publication = readNode(saveDir, workspaceRoot, pointer.nodePath);
  if (
    publication.signature.digest !== pointer.digest ||
    publication.result.campaignId !== pointer.campaignId ||
    publication.result.openingHour !== pointer.openingHour ||
    publication.publishedAt !== pointer.publishedAt
  ) {
    throw new ReconError("RECON_STORAGE_ERROR", "侦察发布节点与指针不一致");
  }
  return { pointer, publication };
}

export function publishReconResult(options: PublishReconOptions): PublishReconOutcome {
  const { saveDir, publication, logger } = options;
  const workspaceRoot = workspaceRootFor(saveDir, options.workspaceRoot);
  const base = {
    operation: "recon",
    phase: "recon",
    campaignId: publication.result.campaignId,
    gameHour: publication.result.openingHour,
  };
  try {
    verifyReconPublication(publication);
    const openingHour = publication.result.openingHour;
    const existing = loadPublishedRecon(saveDir, openingHour, { workspaceRoot });
    if (existing) {
      if (
        existing.publication.signature.digest === publication.signature.digest &&
        existing.publication.requestDigest === publication.requestDigest
      ) {
        logger?.info("recon.duplicate", {
          ...base,
          result: "duplicate",
          counts: {
            tasks: existing.publication.result.tasks.length,
            deliveries: existing.publication.result.deliveries.length,
            officialStateChanged: false,
          },
        });
        return {
          status: "duplicate",
          pointer: existing.pointer,
          publication: existing.publication,
        };
      }
      const error = new ReconError(
        "RECON_ALREADY_PUBLISHED",
        "该轮侦察结果已发布，不能覆盖已披露版本",
      );
      logger?.warn("recon.publish_failed", {
        ...base,
        result: "rejected",
        errorCode: error.code,
        counts: { officialStateChanged: false },
      });
      throw error;
    }
    const digest = publication.signature.digest;
    const nodePath = `${NODES_DIR}/H${padHour(openingHour)}-${digest.slice(0, 16)}.json`;
    writeJsonAtomic(safeResolve(workspaceRoot, nodePath), {
      schemaVersion: 1,
      kind: "recon-publication",
      publication: storedRecon(saveDir, publication),
    });
    options.faultInjector?.("after-recon-node");
    const pointer: ReconPointer = {
      schemaVersion: 1,
      campaignId: publication.result.campaignId,
      openingHour,
      digest,
      nodePath,
      publishedAt: publication.publishedAt,
    };
    options.faultInjector?.("before-recon-pointer-swap");
    writeJsonAtomic(safeResolve(workspaceRoot, pointerRelativePath(openingHour)), pointer);
    logger?.info("recon.published", {
      ...base,
      result: "ok",
      counts: {
        tasks: publication.result.tasks.length,
        deliveries: publication.result.deliveries.length,
        officialStateChanged: false,
      },
    });
    return { status: "published", pointer, publication };
  } catch (error) {
    if (error instanceof ReconError) {
      if (error.code !== "RECON_ALREADY_PUBLISHED") {
        logger?.warn("recon.publish_failed", {
          ...base,
          result: "failed",
          errorCode: error.code,
          counts: { officialStateChanged: false },
        });
      }
      throw error;
    }
    const wrapped = new ReconError(
      "RECON_PUBLISH_INTERRUPTED",
      "侦察发布中断，正式指针未替换",
    );
    logger?.warn("recon.publish_failed", {
      ...base,
      result: "failed",
      errorCode: wrapped.code,
      counts: { officialStateChanged: false },
    });
    throw wrapped;
  }
}

export function listReconFiles(saveDir: string): string[] {
  const walk = (dir: string): string[] => {
    if (!existsSync(dir)) return [];
    const output: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) output.push(...walk(full));
      else if (entry.isFile() && !entry.name.startsWith(".")) {
        output.push(full.slice(saveDir.length + 1).split("\\").join("/"));
      }
    }
    return output;
  };
  const reconDir = join(saveDir, RECON_DIR);
  if (!existsSync(reconDir) || !statSync(reconDir).isDirectory()) return [];
  return walk(reconDir).sort();
}

export function findReconRecovery(
  saveDir: string,
  options: { workspaceRoot?: string } = {},
): {
  orphanFiles: string[];
  tempFiles: string[];
} {
  const workspaceRoot = workspaceRootFor(saveDir, options.workspaceRoot);
  const reconDir = join(workspaceRoot, RECON_DIR);
  if (!existsSync(reconDir)) return { orphanFiles: [], tempFiles: [] };
  const referencedNodes = new Set<string>();
  const nodeFiles: string[] = [];
  const tempFiles: string[] = [];
  const outputPath = (full: string): string =>
    relative(resolve(saveDir), full).split(sep).join("/");
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const relativePath = outputPath(full);
      if (entry.name.startsWith(".") && entry.name.endsWith(".tmp")) {
        tempFiles.push(relativePath);
        continue;
      }
      const insideRecon = relative(workspaceRoot, full).split(sep).join("/");
      if (insideRecon.startsWith(`${NODES_DIR}/`)) {
        nodeFiles.push(insideRecon);
        continue;
      }
      if (/^recon\/H\d+\.json$/.test(insideRecon)) {
        try {
          const pointer = readJsonFile<Partial<ReconPointer>>(full);
          if (pointer && typeof pointer.nodePath === "string") {
            referencedNodes.add(pointer.nodePath);
          }
        } catch {
          // 无效指针由读取路径报告，不阻止恢复扫描。
        }
      }
    }
  };
  walk(reconDir);
  const prefix = relative(resolve(saveDir), resolve(workspaceRoot)).split(sep).join("/");
  return {
    orphanFiles: nodeFiles
      .filter((file) => !referencedNodes.has(file))
      .map((file) => (prefix ? `${prefix}/${file}` : file))
      .sort(),
    tempFiles: tempFiles.sort(),
  };
}
