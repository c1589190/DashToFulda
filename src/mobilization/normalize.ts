import type { Side } from "../model/types.js";
import type {
  MobilizationApproval,
  MobilizationConfigStatus,
  MobilizationFile,
  MobilizationPlan,
  MobilizationPlanNodeInput,
} from "./types.js";
import {
  isRecord,
  parseRatio,
  parseStock,
} from "./stock.js";

function normalizeApproval(
  raw: Record<string, unknown>,
  hasStockTarget: boolean,
): MobilizationApproval {
  const value = String(raw.approval ?? raw.reviewStatus ?? raw.approvalStatus ?? "").toLowerCase();
  if (["approved", "enabled", "active", "confirmed", "scenario-approved"].includes(value)) {
    return "approved";
  }
  if (["pending", "needs-ruling", "unknown", "standby", "draft", "待裁", "待评审"].includes(value)) {
    return "pending";
  }
  if (["excluded", "disabled", "not-included", "not-required", "none", "未纳入", "不适用"].includes(value)) {
    return value === "not-required" || value === "none" || value === "不适用"
      ? "not-required"
      : "excluded";
  }
  if (raw.enabled === false) return "pending";
  if (raw.enabled === true) return "approved";
  const status = String(raw.status ?? "").toLowerCase();
  if (["excluded", "not-included", "not-required"].includes(status)) return "excluded";
  if (["unknown", "needs-ruling"].includes(status)) return "unknown";
  if (["pending", "standby"].includes(status) && !hasStockTarget) return "pending";
  return hasStockTarget ? "approved" : "pending";
}

function normalizeConfigStatus(raw: Record<string, unknown>): MobilizationConfigStatus {
  const value = String(raw.configStatus ?? raw.status ?? "").toLowerCase();
  if (["active", "started", "mobilizing"].includes(value)) return "active";
  if (["completed", "done", "complete"].includes(value)) return "completed";
  if (["terminated", "stopped", "aborted", "halted"].includes(value)) return "terminated";
  if (["excluded", "not-included", "not-required", "disabled"].includes(value)) return "excluded";
  if (["unknown", "needs-ruling"].includes(value)) return "unknown";
  return "pending";
}

function normalizePlanNodes(raw: unknown): MobilizationPlanNodeInput[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const output: MobilizationPlanNodeInput[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const nodeId =
      (typeof item.nodeId === "string" && item.nodeId) ||
      (typeof item.formationNodeId === "string" && item.formationNodeId) ||
      (typeof item.id === "string" && item.id);
    if (!nodeId) continue;
    const arrived = parseStock(item.arrived ?? item.initial ?? item.initialArrived);
    const target = parseStock(item.target ?? item.mobilizationTarget ?? item.fullStrength);
    output.push({
      nodeId,
      ...(arrived ? { arrived } : {}),
      ...(target ? { target } : {}),
    });
  }
  const seen = new Set<string>();
  return output.filter((item) => {
    if (seen.has(item.nodeId)) return false;
    seen.add(item.nodeId);
    return true;
  });
}

function normalizeNotes(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const notes = raw.filter((item): item is string => typeof item === "string" && !!item.trim());
    return notes.length > 0 ? notes.map((item) => item.slice(0, 500)) : undefined;
  }
  if (typeof raw === "string" && raw.trim()) return [raw.trim().slice(0, 500)];
  return undefined;
}

function normalizeOrderedHour(raw: Record<string, unknown>): number | null | undefined {
  const activation = isRecord(raw.activation) ? raw.activation : undefined;
  const candidates = [
    raw.orderedHour,
    raw.orderHour,
    raw.firstStartedHour,
    raw.startedAtHour,
    raw.activationHour,
    activation?.orderedHour,
    activation?.hour,
  ];
  for (const value of candidates) {
    if (value === null) return null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

export function normalizeMobilizationPlan(
  rawInput: unknown,
  fileVersion = "unversioned",
): MobilizationPlan {
  if (!isRecord(rawInput)) {
    throw new Error("动员计划必须为对象");
  }
  const raw = rawInput;
  const nodeId = String(
    raw.nodeId ??
      raw.formationNodeId ??
      raw.rootNodeId ??
      raw.scopeNodeId ??
      raw.motherId ??
      raw.mother ??
      raw.id ??
      "",
  ).trim();
  const motherId = String(raw.motherId ?? raw.mother ?? raw.id ?? nodeId).trim();
  if (!motherId) throw new Error("动员计划缺少 motherId");
  const planId = String(raw.planId ?? raw.id ?? `${motherId}:${nodeId || motherId}`).trim();
  const arrivedRaw =
    raw.arrived ??
    raw.initialArrived ??
    raw.h0Arrived ??
    raw.h0 ??
    raw.initialStock ??
    (isRecord(raw.initial) ? raw.initial : undefined);
  const targetRaw =
    raw.target ??
    raw.mobilizationTarget ??
    raw.fullStrength ??
    raw.planned ??
    raw.plannedTotals ??
    raw.targetStock ??
    raw.standard;
  const arrived = parseStock(arrivedRaw);
  const target = parseStock(targetRaw);
  const normalRaw =
    raw.normalHours ??
    raw.normalDurationHours ??
    raw.durationHours ??
    raw.mobilizationHours ??
    raw.hours ??
    raw.remainingNormalHours ??
    raw.full;
  const normalHours =
    typeof normalRaw === "number" && Number.isFinite(normalRaw) ? normalRaw : undefined;
  const initialRatio = parseRatio(
    raw.initialRatio ?? raw.ratio ?? raw.readiness ?? raw.completeness,
  );
  const orderedHour = normalizeOrderedHour(raw);
  const sideRaw = raw.side;
  const side: Side | undefined = sideRaw === "red" || sideRaw === "blue" ? sideRaw : undefined;
  const sourceRaw = raw.source;
  const source =
    typeof sourceRaw === "string" || isRecord(sourceRaw)
      ? (structuredClone(sourceRaw) as MobilizationPlan["source"])
      : undefined;
  const notes = normalizeNotes(raw.notes ?? raw.note);
  const approval = normalizeApproval(raw, target !== undefined || raw.nodes !== undefined);
  const configStatus = normalizeConfigStatus(raw);
  const planVersion = String(raw.planVersion ?? fileVersion);
  const country = typeof raw.country === "string" ? raw.country : undefined;
  const credibility =
    typeof raw.credibility === "string"
      ? raw.credibility
      : isRecord(source) && typeof source.credibility === "string"
        ? source.credibility
        : undefined;
  const date =
    typeof raw.date === "string"
      ? raw.date
      : isRecord(source) && typeof source.date === "string"
        ? source.date
        : undefined;
  const basis = typeof raw.basis === "string" ? raw.basis : undefined;
  const pendingReason =
    typeof raw.pendingReason === "string"
      ? raw.pendingReason
      : typeof raw.rulingReason === "string"
        ? raw.rulingReason
        : typeof raw.reason === "string"
          ? raw.reason
          : undefined;
  const nodes = normalizePlanNodes(raw.nodes ?? raw.allocations);
  return {
    ...raw,
    planId,
    planVersion,
    motherId,
    nodeId: nodeId || motherId,
    ...(side ? { side } : {}),
    ...(country ? { country } : {}),
    approval,
    configStatus,
    ...(orderedHour !== undefined ? { orderedHour } : {}),
    ...(arrived ? { arrived } : {}),
    ...(target ? { target } : {}),
    ...(initialRatio !== undefined ? { initialRatio } : {}),
    arrivedEstimated: raw.arrivedEstimated === true || raw.estimated === true,
    ...(normalHours !== undefined ? { normalHours } : {}),
    ...(nodes ? { nodes } : {}),
    ...(source ? { source } : {}),
    ...(credibility ? { credibility } : {}),
    ...(date ? { date } : {}),
    ...(basis ? { basis } : {}),
    ...(notes ? { notes } : {}),
    ...(pendingReason ? { pendingReason } : {}),
  };
}

export function normalizeMobilizationFile(raw: unknown): MobilizationFile {
  if (!isRecord(raw)) throw new Error("动员计划文件必须为对象");
  const planVersion = String(raw.planVersion ?? raw.version ?? "unversioned");
  const rawPlans = Array.isArray(raw.plans)
    ? raw.plans
    : Array.isArray(raw.entries)
      ? raw.entries
      : [];
  const plans = rawPlans.map((item) => normalizeMobilizationPlan(item, planVersion));
  const seen = new Set<string>();
  for (const plan of plans) {
    if (seen.has(plan.planId)) {
      throw new Error(`动员计划编号重复：${plan.planId}`);
    }
    seen.add(plan.planId);
  }
  const counts = isRecord(raw.counts) ? structuredClone(raw.counts) : undefined;
  const pending = Array.isArray(raw.pending)
    ? structuredClone(raw.pending as Array<Record<string, unknown>>)
    : undefined;
  return {
    ...raw,
    schemaVersion: 1,
    planVersion,
    ...(typeof raw.generatedAt === "string" ? { generatedAt: raw.generatedAt } : {}),
    ...(typeof raw.notice === "string" ? { notice: raw.notice } : {}),
    plans,
    ...(counts ? { counts } : {}),
    ...(pending ? { pending } : {}),
  };
}

export function normalizeMobilizationState(raw: unknown): undefined {
  void raw;
  return undefined;
}
