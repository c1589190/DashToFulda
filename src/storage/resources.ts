import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { FormationDocument } from "../formations/model.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import type { TemplateLibrary } from "../formations/templates.js";
import type { CampaignState } from "../model/campaign.js";
import { digestOf } from "./digest.js";
import { CommitError } from "./errors.js";
import { readJsonFile, writeJsonAtomic } from "./io.js";

export const FORMATION_EXTERNALIZE_BYTES = 16 * 1024;
export const SAVE_RESOURCES_DIR = "resources";

export interface FormationResourceRef {
  $resource: "formation-document";
  digest: string;
  nodeCount: number;
  schemaVersion: number;
  path: string;
}

export interface StateResourceBundle {
  catalog?: EquipmentCatalog;
  templates?: TemplateLibrary;
}

export function isFormationResourceRef(value: unknown): value is FormationResourceRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Partial<FormationResourceRef>;
  return (
    ref.$resource === "formation-document" &&
    typeof ref.digest === "string" &&
    typeof ref.path === "string" &&
    typeof ref.nodeCount === "number"
  );
}

function safeResourcePath(saveDir: string, relativePath: string): string {
  if (relativePath.startsWith("/") || relativePath.includes("\\")) {
    throw new CommitError("STORAGE_READ_ERROR", "资源路径必须为相对路径");
  }
  const root = resolve(saveDir);
  const target = resolve(root, relativePath);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new CommitError("STORAGE_READ_ERROR", "资源路径越界");
  }
  return target;
}

function formationRelativePath(digest: string): string {
  return `${SAVE_RESOURCES_DIR}/formations/${digest}.json`;
}

/** 写入内容寻址编制文档；同摘要已存在时复用，不重复写盘。 */
export function writeFormationResource(saveDir: string, document: FormationDocument): FormationResourceRef {
  const digest = digestOf(document);
  const relativePath = formationRelativePath(digest);
  const path = join(saveDir, relativePath);
  let reusable = false;
  if (existsSync(path)) {
    try {
      const raw = readJsonFile<{ document?: FormationDocument }>(path);
      if (raw?.document && digestOf(raw.document) === digest) reusable = true;
    } catch {
      reusable = false;
    }
  }
  if (!reusable) {
    writeJsonAtomic(path, {
      schemaVersion: 1,
      kind: "formation-document",
      digest,
      document,
    });
  }
  return {
    $resource: "formation-document",
    digest,
    nodeCount: document.nodes.length,
    schemaVersion: document.schemaVersion ?? 2,
    path: relativePath,
  };
}

export function readFormationResource(saveDir: string, digest: string): FormationDocument {
  const relativePath = formationRelativePath(digest);
  const path = safeResourcePath(saveDir, relativePath);
  if (!existsSync(path)) {
    throw new CommitError("STORAGE_READ_ERROR", `编制资源缺失：${digest}`);
  }
  let raw: { document?: FormationDocument; digest?: string };
  try {
    raw = readJsonFile<{ document?: FormationDocument; digest?: string }>(path);
  } catch {
    throw new CommitError("STORAGE_READ_ERROR", "编制资源无法解析");
  }
  if (!raw?.document || digestOf(raw.document) !== digest) {
    throw new CommitError("STORAGE_READ_ERROR", "编制资源摘要不一致");
  }
  return structuredClone(raw.document);
}

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** 序列化状态：大型编制文档外置为内容寻址引用，小型旧样例保持内嵌原样。 */
export function serializeStateForStorage(saveDir: string, state: CampaignState): CampaignState {
  const clone = structuredClone(state);
  if (byteLength(clone.formations) <= FORMATION_EXTERNALIZE_BYTES) return clone;
  const ref = writeFormationResource(saveDir, clone.formations);
  const stored = {
    ...clone,
    formations: ref,
  } as unknown as CampaignState;
  return stored;
}

export function hydrateState(saveDir: string, rawState: CampaignState): CampaignState {
  const clone = structuredClone(rawState) as unknown as Record<string, unknown>;
  const formations = clone.formations;
  if (isFormationResourceRef(formations)) {
    clone.formations = readFormationResource(saveDir, formations.digest);
  }
  return clone as unknown as CampaignState;
}

export function saveResourceRelativePath(kind: "catalog" | "templates", digest: string): string {
  return `${SAVE_RESOURCES_DIR}/${kind}/${digest}.json`;
}

/** 写入静态装备目录/模板资源（按内容摘要去重），返回摘要供状态引用。 */
export function writeStateResources(
  saveDir: string,
  bundle: StateResourceBundle | undefined,
): { catalogDigest?: string; templatesDigest?: string } {
  const output: { catalogDigest?: string; templatesDigest?: string } = {};
  if (!bundle) return output;
  if (bundle.catalog) {
    const digest = digestOf(bundle.catalog);
    const relativePath = saveResourceRelativePath("catalog", digest);
    const path = join(saveDir, relativePath);
    if (!existsSync(path)) {
      writeJsonAtomic(path, { schemaVersion: 1, kind: "equipment-catalog", digest, catalog: bundle.catalog });
    }
    output.catalogDigest = digest;
  }
  if (bundle.templates) {
    const digest = digestOf(bundle.templates);
    const relativePath = saveResourceRelativePath("templates", digest);
    const path = join(saveDir, relativePath);
    if (!existsSync(path)) {
      writeJsonAtomic(path, { schemaVersion: 1, kind: "template-library", digest, templates: bundle.templates });
    }
    output.templatesDigest = digest;
  }
  return output;
}

export function readStateResource<T>(saveDir: string, kind: "catalog" | "templates", digest: string): T {
  const path = safeResourcePath(saveDir, saveResourceRelativePath(kind, digest));
  if (!existsSync(path)) {
    throw new CommitError("STORAGE_READ_ERROR", `${kind} 资源缺失：${digest}`);
  }
  const raw = readJsonFile<Record<string, unknown>>(path);
  const payload = kind === "catalog" ? raw.catalog : raw.templates;
  if (!payload || digestOf(payload) !== digest) {
    throw new CommitError("STORAGE_READ_ERROR", `${kind} 资源摘要不一致`);
  }
  return structuredClone(payload) as T;
}

export function formationResourceSize(path: string): number {
  return readFileSync(path, "utf8").length;
}
