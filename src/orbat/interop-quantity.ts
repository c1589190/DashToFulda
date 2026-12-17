import {
  FormationError,
  type Quantity,
  type QuantityStatus,
  type QuantitySource,
} from "../formations/model.js";
import type { InteropReportItem } from "./interop-types.js";

export interface QuantityParseContext {
  report: InteropReportItem[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function mapEvidenceStatus(status: unknown): QuantityStatus | null {
  if (status === "known" || status === "actual" || status === "standard") return "known";
  if (status === "estimated" || status === "estimate") return "estimated";
  if (status === "unknown") return "unknown";
  if (status === "ambiguous" || status === "legacy-ambiguous") return "ambiguous";
  return null;
}

export function parseEvidence(raw: unknown): { status: QuantityStatus; source?: QuantitySource | string } | null {
  if (typeof raw === "string") {
    const status = mapEvidenceStatus(raw);
    return status ? { status } : null;
  }
  if (!isPlainObject(raw)) return null;
  const status = mapEvidenceStatus(raw.status);
  if (!status) return null;
  const source = raw.source;
  return {
    status,
    ...(isPlainObject(source) || typeof source === "string"
      ? { source: structuredClone(source) as QuantitySource | string }
      : {}),
  };
}

function sourceBasis(source: QuantitySource | string | undefined): string | undefined {
  if (typeof source === "string") return source;
  if (!source) return undefined;
  const parts = [source.title, source.page ? `p.${source.page}` : undefined, source.method, source.note]
    .filter((item): item is string => typeof item === "string" && item.trim() !== "");
  return parts.length ? parts.join(" / ") : undefined;
}

export function quantityFromRaw(
  raw: unknown,
  evidenceRaw: unknown,
  context: QuantityParseContext,
  itemLabel: string,
): Quantity {
  if (isPlainObject(raw) && typeof raw.status === "string") {
    if (raw.status === "known" || raw.status === "estimated" || raw.status === "unknown" || raw.status === "ambiguous") {
      return normalizeOurQuantity(raw, itemLabel);
    }
    const worldStatus = mapEvidenceStatus(raw.status);
    if (worldStatus && (raw.status === "legacy-ambiguous" || raw.status === "actual" || raw.status === "standard" || raw.status === "estimate")) {
      const value = typeof raw.value === "number" ? raw.value : undefined;
      const quantity: Quantity = { status: worldStatus };
      if (worldStatus === "known" || worldStatus === "estimated") {
        if (value === undefined || !Number.isFinite(value) || value < 0) {
          throw new FormationError("INVALID_QUANTITY", `导入数量无效：${itemLabel}`);
        }
        quantity.value = value;
      }
      const source = typeof raw.source === "string" ? raw.source : undefined;
      if (source) {
        quantity.basis = source;
        quantity.source = source;
      }
      if (typeof raw.confidence === "number") quantity.confidence = raw.confidence;
      return quantity;
    }
  }
  const evidence = parseEvidence(evidenceRaw);
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      throw new FormationError("INVALID_QUANTITY", `导入数量必须是非负有限数：${itemLabel}`);
    }
    if (!evidence) {
      if (raw === 0) {
        context.report.push({
          code: "legacy-zero-ambiguous",
          message: "缺少证据的零数量按旧资料歧义处理，不视为确认零",
          detail: itemLabel,
        });
        return { status: "ambiguous", note: "未标注证据的零值（legacy-ambiguous）" };
      }
      return { status: "known", value: raw };
    }
    if (evidence.status === "known") return { status: "known", value: raw, ...(evidence.source ? { source: evidence.source } : {}) };
    if (evidence.status === "estimated") {
      const basis = sourceBasis(evidence.source);
      return {
        status: "estimated",
        value: raw,
        ...(basis ? { basis } : {}),
        ...(evidence.source ? { source: evidence.source } : {}),
      };
    }
    if (evidence.status === "unknown") {
      return { status: "unknown", note: sourceBasis(evidence.source) ?? "来源标记为未知", ...(evidence.source ? { source: evidence.source } : {}) };
    }
    return { status: "ambiguous", note: sourceBasis(evidence.source) ?? "旧资料口径歧义", ...(evidence.source ? { source: evidence.source } : {}) };
  }
  if (raw === undefined || raw === null) {
    if (evidence?.status === "unknown") {
      return { status: "unknown", note: sourceBasis(evidence.source) ?? "未知数量", ...(evidence.source ? { source: evidence.source } : {}) };
    }
    if (evidence?.status === "ambiguous") {
      return { status: "ambiguous", note: sourceBasis(evidence.source) ?? "旧资料歧义", ...(evidence.source ? { source: evidence.source } : {}) };
    }
    return { status: "unknown", note: "缺少数量记录" };
  }
  throw new FormationError("INVALID_QUANTITY", `无法识别的数量格式：${itemLabel}`);
}

function normalizeOurQuantity(raw: Record<string, unknown>, label: string): Quantity {
  const status = raw.status as QuantityStatus;
  const quantity: Quantity = { status };
  if (status === "known" || status === "estimated") {
    if (typeof raw.value !== "number" || !Number.isFinite(raw.value) || raw.value < 0) {
      throw new FormationError("INVALID_QUANTITY", `导入数量缺失有效数值：${label}`);
    }
    quantity.value = raw.value;
  }
  if (typeof raw.basis === "string") quantity.basis = raw.basis;
  if (typeof raw.confidence === "number") quantity.confidence = raw.confidence;
  if (typeof raw.note === "string") quantity.note = raw.note;
  if (isPlainObject(raw.source) || typeof raw.source === "string") {
    quantity.source = structuredClone(raw.source) as QuantitySource | string;
  }
  return quantity;
}

export function mergeQuantities(existing: Quantity, incoming: Quantity, label: string): Quantity {
  if (
    (existing.status === "known" || existing.status === "estimated") &&
    (incoming.status === "known" || incoming.status === "estimated")
  ) {
    const estimated = existing.status === "estimated" || incoming.status === "estimated";
    const value = (existing.value ?? 0) + (incoming.value ?? 0);
    return {
      status: estimated ? "estimated" : "known",
      value,
      ...(existing.basis || incoming.basis ? { basis: [existing.basis, incoming.basis].filter(Boolean).join(" + ") } : {}),
      ...(existing.source || incoming.source ? { source: existing.source ?? incoming.source } : {}),
    };
  }
  void label;
  return existing.status === "known" || existing.status === "estimated" ? existing : existing;
}

