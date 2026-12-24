import { existsSync, readFileSync, lstatSync } from "node:fs";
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

export interface MobilizationPlansResourceRef {
  $resource: "mobilization-plans";
  digest: string;
  planVersion: string;
  planCount: number;
  path: string;
}

export interface ReforgerPlanResourceRef {
  $resource: "reforger-plan";
  digest: string;
  planVersion: string;
  groupCount: number;
  recipientCount: number;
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

export function isReforgerPlanResourceRef(value: unknown): value is ReforgerPlanResourceRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Partial<ReforgerPlanResourceRef>;
  return (
    ref.$resource === "reforger-plan" &&
    typeof ref.digest === "string" &&
    typeof ref.path === "string" &&
    typeof ref.planVersion === "string" &&
    typeof ref.recipientCount === "number"
  );
}

export function isMobilizationPlansResourceRef(value: unknown): value is MobilizationPlansResourceRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Partial<MobilizationPlansResourceRef>;
  return (
    ref.$resource === "mobilization-plans" &&
    typeof ref.digest === "string" &&
    typeof ref.path === "string" &&
    typeof ref.planCount === "number" &&
    typeof ref.planVersion === "string"
  );
}

export function safeResourcePath(saveDir: string, relativePath: string): string {
  if (relativePath.startsWith("/") || relativePath.includes("\\")) {
    throw new CommitError("STORAGE_READ_ERROR", "资源路径必须为相对路径");
  }
  const root = resolve(saveDir);
  const target = resolve(root, relativePath);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new CommitError("STORAGE_READ_ERROR", "资源路径越界");
  }
  if (!/^resources\/[a-z-]+\/[a-f0-9]{64}\.json$/.test(relativePath)) throw new CommitError('STORAGE_READ_ERROR','资源标识无效');
  let cursor=root;
  for(const part of ['',...relativePath.split('/')]) {
    cursor=join(cursor,part);
    if(lstatSync(cursor,{throwIfNoEntry:false})?.isSymbolicLink()) throw new CommitError('STORAGE_READ_ERROR','资源路径不可使用链接');
  }
  return target;
}

function formationRelativePath(digest: string): string {
  return `${SAVE_RESOURCES_DIR}/formations/${digest}.json`;
}

function mobilizationRelativePath(digest: string): string {
  return `${SAVE_RESOURCES_DIR}/mobilization-plans/${digest}.json`;
}

function reforgerPlanRelativePath(digest: string): string {
  return `${SAVE_RESOURCES_DIR}/reforger-plans/${digest}.json`;
}

export function writeReforgerPlanResource(
  saveDir: string,
  planVersion: string,
  plan: Record<string, unknown>,
): ReforgerPlanResourceRef {
  const digest = digestOf(plan);
  const relativePath = reforgerPlanRelativePath(digest);
  const path = safeResourcePath(saveDir, relativePath);
  let reusable = false;
  if (existsSync(path)) {
    try {
      const raw = readJsonFile<{ plan?: Record<string, unknown> }>(path);
      if (raw?.plan && digestOf(raw.plan) === digest) reusable = true;
    } catch {
      reusable = false;
    }
  }
  if (!reusable) {
    writeJsonAtomic(path, {
      schemaVersion: 1,
      kind: "reforger-plan",
      digest,
      planVersion,
      plan,
    });
  }
  return {
    $resource: "reforger-plan",
    digest,
    planVersion,
    groupCount: Array.isArray(plan.groups) ? plan.groups.length : 0,
    recipientCount: Array.isArray(plan.recipients) ? plan.recipients.length : 0,
    path: relativePath,
  };
}

export function readReforgerPlanResource(saveDir: string, digest: string): Record<string, unknown> {
  const path = safeResourcePath(saveDir, reforgerPlanRelativePath(digest));
  if (!existsSync(path)) {
    throw new CommitError("STORAGE_READ_ERROR", `返德者计划资源缺失：${digest}`);
  }
  let raw: { plan?: Record<string, unknown>; digest?: string };
  try {
    raw = readJsonFile<{ plan?: Record<string, unknown>; digest?: string }>(path);
  } catch {
    throw new CommitError("STORAGE_READ_ERROR", "返德者计划资源无法解析");
  }
  if (!raw?.plan || digestOf(raw.plan) !== digest) {
    throw new CommitError("STORAGE_READ_ERROR", "返德者计划资源摘要不一致");
  }
  return structuredClone(raw.plan);
}

export function writeMobilizationPlansResource(
  saveDir: string,
  planVersion: string,
  plans: unknown[],
): MobilizationPlansResourceRef {
  const digest = digestOf(plans);
  const relativePath = mobilizationRelativePath(digest);
  const path = safeResourcePath(saveDir, relativePath);
  let reusable = false;
  if (existsSync(path)) {
    try {
      const raw = readJsonFile<{ plans?: unknown[] }>(path);
      if (Array.isArray(raw?.plans) && digestOf(raw.plans) === digest) reusable = true;
    } catch {
      reusable = false;
    }
  }
  if (!reusable) {
    writeJsonAtomic(path, {
      schemaVersion: 1,
      kind: "mobilization-plans",
      digest,
      planVersion,
      plans,
    });
  }
  return {
    $resource: "mobilization-plans",
    digest,
    planVersion,
    planCount: plans.length,
    path: relativePath,
  };
}

export function readMobilizationPlansResource(saveDir: string, digest: string): unknown[] {
  const relativePath = mobilizationRelativePath(digest);
  const path = safeResourcePath(saveDir, relativePath);
  if (!existsSync(path)) {
    throw new CommitError("STORAGE_READ_ERROR", `动员计划资源缺失：${digest}`);
  }
  let raw: { plans?: unknown[]; digest?: string };
  try {
    raw = readJsonFile<{ plans?: unknown[]; digest?: string }>(path);
  } catch {
    throw new CommitError("STORAGE_READ_ERROR", "动员计划资源无法解析");
  }
  if (!Array.isArray(raw?.plans) || digestOf(raw.plans) !== digest) {
    throw new CommitError("STORAGE_READ_ERROR", "动员计划资源摘要不一致");
  }
  return structuredClone(raw.plans);
}

/** 写入内容寻址编制文档；同摘要已存在时复用，不重复写盘。 */
export function writeFormationResource(saveDir: string, document: FormationDocument): FormationResourceRef {
  const digest = digestOf(document);
  const relativePath = formationRelativePath(digest);
  const path = safeResourcePath(saveDir, relativePath);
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

/** 序列化状态：大型编制文档与动员计划目录外置为内容寻址引用，小型旧样例保持内嵌原样。 */
export function serializeStateForStorage(saveDir: string, state: CampaignState): CampaignState {
  const clone = structuredClone(state);
  let stored: Record<string, unknown> = { ...clone };
  if (byteLength(clone.formations) > FORMATION_EXTERNALIZE_BYTES) {
    stored.formations = writeFormationResource(saveDir, clone.formations);
  }
  if (clone.mobilization && byteLength(clone.mobilization.plans) > FORMATION_EXTERNALIZE_BYTES) {
    const ref = writeMobilizationPlansResource(
      saveDir,
      clone.mobilization.planVersion,
      clone.mobilization.plans,
    );
    stored.mobilization = { ...clone.mobilization, plans: ref };
  }
  if (clone.reforger && byteLength(clone.reforger.plan) > FORMATION_EXTERNALIZE_BYTES) {
    const ref = writeReforgerPlanResource(
      saveDir,
      clone.reforger.planVersion,
      clone.reforger.plan as unknown as Record<string, unknown>,
    );
    stored.reforger = { ...clone.reforger, plan: ref };
  }
  return stored as unknown as CampaignState;
}

export function hydrateState(saveDir: string, rawState: CampaignState): CampaignState {
  const clone = structuredClone(rawState) as unknown as Record<string, unknown>;
  const formations = clone.formations;
  if (formations && typeof formations==='object' && '$resource' in formations && !isFormationResourceRef(formations)) throw new CommitError('STORAGE_READ_ERROR','编制引用损坏');
  if (isFormationResourceRef(formations)) {
    const doc=readFormationResource(saveDir, formations.digest);
    if(formations.path!==formationRelativePath(formations.digest) || formations.schemaVersion!==(doc.schemaVersion??2) || formations.nodeCount!==doc.nodes.length) throw new CommitError('STORAGE_READ_ERROR','编制引用版本不一致');
    clone.formations=doc;
  }
  const mobilization = clone.mobilization as Record<string, unknown> | undefined;
  if (mobilization && isMobilizationPlansResourceRef(mobilization.plans)) {
    if(mobilization.plans.path!==mobilizationRelativePath(mobilization.plans.digest)||mobilization.plans.planVersion!==mobilization.planVersion) throw new CommitError('STORAGE_READ_ERROR','动员计划版本不一致');
    mobilization.plans = readMobilizationPlansResource(saveDir, mobilization.plans.digest);
  }
  const reforger = clone.reforger as Record<string, unknown> | undefined;
  if (reforger && isReforgerPlanResourceRef(reforger.plan)) {
    if(reforger.plan.path!==reforgerPlanRelativePath(reforger.plan.digest)||reforger.plan.planVersion!==reforger.planVersion) throw new CommitError('STORAGE_READ_ERROR','返德者计划版本不一致');
    reforger.plan = readReforgerPlanResource(saveDir, reforger.plan.digest);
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
    const path = safeResourcePath(saveDir, relativePath);
    if (!existsSync(path)) {
      writeJsonAtomic(path, { schemaVersion: 1, kind: "equipment-catalog", digest, catalog: bundle.catalog });
    }
    output.catalogDigest = digest;
  }
  if (bundle.templates) {
    const digest = digestOf(bundle.templates);
    const relativePath = saveResourceRelativePath("templates", digest);
    const path = safeResourcePath(saveDir, relativePath);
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
