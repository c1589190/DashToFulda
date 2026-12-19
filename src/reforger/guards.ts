import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { TrialError } from "../simulation/errors.js";
import type { OrderAction, OrderCandidate } from "../orders/types.js";
import type { ReforgerRecipientState } from "./types.js";

const EPS = 1e-9;

export function findRecipientByNode(
  state: CampaignState,
  nodeId: string,
): ReforgerRecipientState | undefined {
  const reforger = state.reforger;
  if (!reforger) return undefined;
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
  let cursor: string | null | undefined = nodeId;
  const ancestors = new Set<string>();
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    ancestors.add(cursor);
    cursor = nodes.get(cursor)?.parent_id ?? null;
  }
  return Object.values(reforger.recipients)
    .sort((a, b) => a.unitId.localeCompare(b.unitId))
    .find((recipient) => ancestors.has(recipient.nodeId));
}

export function findRecipientByUnit(
  state: CampaignState,
  unitId: string,
): ReforgerRecipientState | undefined {
  const reforger = state.reforger;
  if (!reforger) return undefined;
  const direct = reforger.recipients[unitId];
  if (direct) return direct;
  const unit = state.units[unitId];
  if (unit) return findRecipientByNode(state, unit.formationNodeId);
  const node = state.formations.nodes.find((item) => item.id === unitId);
  return node ? findRecipientByNode(state, node.id) : undefined;
}

export function refitEndForNode(state: CampaignState, nodeId: string): number | undefined {
  return findRecipientByNode(state, nodeId)?.refitEndHour;
}

export function recipientMobilizationAllowedAt(
  recipient: ReforgerRecipientState,
  hour: number,
): boolean {
  return hour >= recipient.refitEndHour - EPS;
}

function requiredMobilizationFor(
  state: CampaignState,
  recipient: ReforgerRecipientState,
): { planId: string; completionHour: number; terminated: boolean } | undefined {
  const mobilization = state.mobilization;
  if (!mobilization) return undefined;
  const explicit = recipient.requiredMobilizationPlanId;
  let plans = explicit
    ? mobilization.plans.filter((plan) => plan.planId === explicit)
    : mobilization.plans.filter((plan) => {
        if (plan.approval !== "approved") return false;
        if (plan.motherId === recipient.unitId || plan.nodeId === recipient.nodeId) return true;
        return plan.nodeId.startsWith(`${recipient.nodeId}:`);
      });
  if (plans.length === 0 && explicit) {
    return { planId: explicit, completionHour: Number.POSITIVE_INFINITY, terminated: false };
  }
  plans = plans.filter((plan) => plan.approval === "approved" || plan.planId === explicit);
  if (plans.length === 0) return undefined;
  let completionHour = 0;
  let terminated = false;
  for (const plan of plans) {
    const nodes = Object.values(mobilization.nodes)
      .filter((node) => node.planId === plan.planId)
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    if (nodes.length === 0) continue;
    for (const node of nodes) {
      if (node.status === "terminated") {
        terminated = true;
        continue;
      }
      if (node.status === "completed") {
        completionHour = Math.max(completionHour, node.completionHour ?? node.expectedCompletionHour ?? 0);
        continue;
      }
      if (node.status === "pending") {
        completionHour = Number.POSITIVE_INFINITY;
        continue;
      }
      const normalHours = node.normalSeconds / 3600;
      const remainingSeconds = Math.max(0, node.normalSeconds - node.effectiveSeconds);
      const firstStart = node.firstStartedHour ?? 0;
      const effectiveStart = Math.max(firstStart, recipient.refitEndHour);
      const clampedExpected = node.expectedCompletionHour !== undefined
        ? Math.max(node.expectedCompletionHour, effectiveStart + remainingSeconds / 3600)
        : effectiveStart + (remainingSeconds / 3600 || normalHours);
      completionHour = Math.max(completionHour, clampedExpected);
    }
  }
  return { planId: plans[0]!.planId, completionHour, terminated };
}

export interface ReforgerActionGate {
  allowed: boolean;
  reason?: "not-arrived" | "refit" | "assembly" | "mobilization" | "mobilization-terminated" | "mobilization-plan-missing";
  recipient?: ReforgerRecipientState;
  mobilizeAllowed: boolean;
  readyHour?: number;
}

export function reforgerGateAt(
  state: CampaignState,
  recipient: ReforgerRecipientState,
  hour: number,
): ReforgerActionGate {
  const mobilizeAllowed = recipientMobilizationAllowedAt(recipient, hour);
  const mob = requiredMobilizationFor(state, recipient);
  let requiredHour = recipient.availableHour;
  if (mob?.planId) {
    if (!Number.isFinite(mob.completionHour)) {
      return {
        allowed: false,
        reason: "mobilization-plan-missing",
        recipient,
        mobilizeAllowed,
      };
    }
    requiredHour = Math.max(requiredHour, mob.completionHour);
    if (mob.terminated) {
      return {
        allowed: false,
        reason: "mobilization-terminated",
        recipient,
        mobilizeAllowed,
        readyHour: requiredHour,
      };
    }
  }
  if (hour < recipient.arrivingHour - EPS) {
    return { allowed: false, reason: "not-arrived", recipient, mobilizeAllowed, readyHour: requiredHour };
  }
  if (hour < recipient.refitEndHour - EPS) {
    return { allowed: false, reason: "refit", recipient, mobilizeAllowed, readyHour: requiredHour };
  }
  if (hour < recipient.assemblyHour - EPS) {
    return { allowed: false, reason: "assembly", recipient, mobilizeAllowed, readyHour: requiredHour };
  }
  if (hour < requiredHour - EPS) {
    return {
      allowed: false,
      reason: mob?.planId ? "mobilization" : "assembly",
      recipient,
      mobilizeAllowed,
      readyHour: requiredHour,
    };
  }
  return { allowed: true, recipient, mobilizeAllowed, readyHour: requiredHour };
}

export function actionGateForUnit(
  state: CampaignState,
  unitId: string,
  hour: number,
): ReforgerActionGate | undefined {
  const recipient = findRecipientByUnit(state, unitId);
  return recipient ? reforgerGateAt(state, recipient, hour) : undefined;
}

export function actionGateForNode(
  state: CampaignState,
  nodeId: string,
  hour: number,
): ReforgerActionGate | undefined {
  const recipient = findRecipientByNode(state, nodeId);
  return recipient ? reforgerGateAt(state, recipient, hour) : undefined;
}

const REASON_TEXT: Record<string, string> = {
  "not-arrived": "人员尚未到达",
  refit: "预置装备换装尚未结束",
  assembly: "集结尚未完成",
  mobilization: "必要动员尚未完成",
  "mobilization-terminated": "动员已中止，需裁判复核",
  "mobilization-plan-missing": "必要动员计划缺失",
};

export function assertReforgerActionGate(
  state: CampaignState,
  gate: ReforgerActionGate | undefined,
  unitId: string,
  hour: number,
  phase: "summary" | "3B" | "3C" = "summary",
  action = "action",
): void {
  if (!gate || gate.allowed) return;
  throw new TrialError(
    gate.reason === "mobilization-terminated" || gate.reason === "mobilization-plan-missing"
      ? "NEEDS_RULING"
      : "INVALID_REFEREE_INPUT",
    phase,
    `单位 ${unitId} 在 H+${hour} 不能执行 ${action}：${REASON_TEXT[gate.reason ?? ""] ?? "返德者未就绪"}`,
    {
      ...(gate.reason === "mobilization-terminated" || gate.reason === "mobilization-plan-missing"
        ? { missing: [`reforger.${unitId}.mobilization`] }
        : {}),
      details: {
        reason: `reforger-${gate.reason ?? "not-ready"}`,
        unitId,
        hour,
        refitEndHour: gate.recipient?.refitEndHour,
        assemblyHour: gate.recipient?.assemblyHour,
        readyHour: gate.readyHour,
      },
    },
  );
}

export function extractAlliedDrawAction(action: OrderAction): {
  depotId?: string;
  model?: string;
  quantity?: number;
  receivingNodeId?: string;
  orderAuthorization?: string;
} {
  const params = (action.parameters ?? {}) as Record<string, unknown>;
  const pickString = (...values: unknown[]): string | undefined => {
    for (const value of values) {
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  const rawQuantity = params.quantity ?? params.amount ?? action.targetId;
  const quantity =
    typeof rawQuantity === "number"
      ? rawQuantity
      : typeof rawQuantity === "string" && rawQuantity.trim() && Number.isFinite(Number(rawQuantity))
        ? Number(rawQuantity)
        : undefined;
  return {
    depotId: pickString(params.depotId, params.depot, params.siteId),
    model: pickString(params.model, params.equipmentModel, params.resourceType),
    quantity,
    receivingNodeId: pickString(
      params.receivingNodeId,
      params.receiverNodeId,
      params.receiverNode,
      params.receivingNode,
    ),
    orderAuthorization: pickString(params.orderAuthorization, params.authorizationRef, params.orderRef),
  };
}

export function validateAlliedDrawOrderAction(
  state: CampaignState,
  seat: SeatId,
  action: OrderAction,
): void {
  const reforger = state.reforger;
  if (!reforger) {
    throw new TrialError("INVALID_RULING", "summary", "当前战局未启用返德者预置仓库", {
      details: { actionId: action.actionId },
    });
  }
  const type = action.type.trim().toLowerCase();
  if (type !== "allied-draw" && type !== "allieddraw" && type !== "allied_draw") return;
  const side: Side = seat.startsWith("red:") ? "red" : "blue";
  if (!seat.endsWith(":hq")) {
    throw new TrialError("NEEDS_RULING", "summary", "欧洲友军提领令必须由总部席签发", {
      details: { seat, actionId: action.actionId },
    });
  }
  const params = extractAlliedDrawAction(action);
  if (!params.depotId || !params.model || params.quantity === undefined || !params.receivingNodeId) {
    throw new TrialError("NEEDS_RULING", "summary", "欧洲友军提领令缺少仓库、型号、数量或接收节点", {
      missing: [`orders.${action.actionId}.alliedDraw`],
    });
  }
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new TrialError("INVALID_RULING", "summary", "欧洲友军提领数量必须为正整数", {
      details: { actionId: action.actionId, quantity: params.quantity },
    });
  }
  const site = reforger.plan.sites.find((item) => item.id === params.depotId);
  if (!site) {
    throw new TrialError("NEEDS_RULING", "summary", `欧洲友军提领引用未知仓库 ${params.depotId}`, {
      missing: [`reforger.sites.${params.depotId}`],
    });
  }
  const group = reforger.plan.groups.find((item) => item.siteIds.includes(site.id));
  if (group && group.side !== side) {
    throw new TrialError("NEEDS_RULING", "summary", "越权提领敌方或非本方仓库", {
      details: { seat, side, depotId: site.id, depotSide: group.side },
    });
  }
  if (reforger.plan.modelClassification[params.model] !== "prepositioned") {
    throw new TrialError("INVALID_RULING", "summary", `欧洲友军提领型号错误：${params.model}`, {
      details: { actionId: action.actionId, model: params.model },
    });
  }
  if (!reforger.plan.alliedReceivers.some((receiver) => receiver.nodeId === params.receivingNodeId)) {
    throw new TrialError("NEEDS_RULING", "summary", `接收节点不在欧洲盟军白名单：${params.receivingNodeId}`, {
      missing: [`alliedReceivers.${params.receivingNodeId}`],
      details: { actionId: action.actionId },
    });
  }
  const node = state.formations.nodes.find((item) => item.id === params.receivingNodeId);
  if (!node || node.metadata?.offMap) {
    throw new TrialError("NEEDS_RULING", "summary", `欧洲盟军接收节点不存在或尚未在图：${params.receivingNodeId}`, {
      missing: [`formation.nodes.${params.receivingNodeId}`],
      details: { actionId: action.actionId },
    });
  }
}

function isAlliedDrawType(type: string): boolean {
  return ["allied-draw", "allieddraw", "allied_draw"].includes(type);
}

function extractDepotAttackAction(action: OrderAction): { depotId?: string } {
  const params = (action.parameters ?? {}) as Record<string, unknown>;
  const pick = (...values: unknown[]): string | undefined => {
    for (const value of values) {
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  return {
    depotId: pick(params.depotId, params.depot, params.siteId, action.targetId),
  };
}

export function validateDepotAttackOrderAction(
  state: CampaignState,
  seat: SeatId,
  action: OrderAction,
): void {
  const reforger = state.reforger;
  if (!reforger) return;
  const type = action.type.trim().toLowerCase();
  const params = (action.parameters ?? {}) as Record<string, unknown>;
  const looksDepot =
    type.includes("depot") ||
    params.targetKind === "depot" ||
    params.depotId !== undefined ||
    params.depot !== undefined;
  if (!looksDepot || isAlliedDrawType(type)) return;
  const depotId = extractDepotAttackAction(action).depotId;
  if (!depotId) {
    throw new TrialError("NEEDS_RULING", "summary", "袭仓意图缺少目标仓库", {
      missing: [`orders.${action.actionId}.depotId`],
    });
  }
  const site = reforger.plan.sites.find((item) => item.id === depotId);
  if (!site) {
    throw new TrialError("NEEDS_RULING", "summary", `袭仓意图引用未知仓库 ${depotId}`, {
      missing: [`reforger.sites.${depotId}`],
    });
  }
  const group = reforger.plan.groups.find((item) => item.siteIds.includes(depotId));
  const side = seat.startsWith("red:") ? "red" : "blue";
  if (group && group.side === side) {
    throw new TrialError("INVALID_RULING", "summary", "不能下达袭扰本方仓库的命令", {
      details: { seat, depotId, depotSide: group.side },
    });
  }
}

export function validateReforgerOrderCandidate(
  state: CampaignState,
  candidate: OrderCandidate,
): void {
  if (!state.reforger) return;
  const openingHour = state.hour;
  const touched: Array<{ id: string; hour: number; kind: string }> = [];
  for (const unitId of candidate.units) {
    touched.push({ id: unitId, hour: candidate.earliestEffectiveHour ?? openingHour, kind: candidate.kind });
  }
  if (candidate.transfer) {
    touched.push({
      id: candidate.transfer.nodeId,
      hour: candidate.earliestEffectiveHour ?? openingHour,
      kind: "transfer",
    });
  }
  for (const action of candidate.actions ?? []) {
    validateAlliedDrawOrderAction(state, candidate.seat, action);
    validateDepotAttackOrderAction(state, candidate.seat, action);
    const actionHour = action.startHour ?? action.earliestEffectiveHour ?? candidate.earliestEffectiveHour ?? openingHour;
    const type = action.type.trim().toLowerCase();
    if (type === "allied-draw" || type === "allieddraw" || type === "allied_draw") continue;
    const targets = [
      ...(action.targetUnitIds ?? []),
      ...(action.targetUnit ? [action.targetUnit] : []),
      ...(action.targetId && state.formations.nodes.some((node) => node.id === action.targetId)
        ? [action.targetId]
        : []),
    ];
    for (const targetId of targets) {
      touched.push({ id: targetId, hour: actionHour, kind: type });
    }
  }
  for (const item of touched) {
    const gate = actionGateForUnit(state, item.id, item.hour) ?? actionGateForNode(state, item.id, item.hour);
    if (gate && !gate.allowed) {
      throw new TrialError("INVALID_RULING", "summary", `返德者单位 ${item.id} 尚未就绪，不能签发 ${item.kind}`, {
        details: {
          unitId: item.id,
          hour: item.hour,
          reason: `reforger-${gate.reason ?? "not-ready"}`,
          refitEndHour: gate.recipient?.refitEndHour,
          assemblyHour: gate.recipient?.assemblyHour,
          readyHour: gate.readyHour,
        },
      });
    }
  }
}
