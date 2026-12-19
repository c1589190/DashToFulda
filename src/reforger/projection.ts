import type { CampaignState } from "../model/campaign.js";
import type { SeatId, Side } from "../model/types.js";
import { seatSide } from "../model/types.js";
import {
  findRecipientByNode,
  findRecipientByUnit,
  reforgerGateAt,
  type ReforgerActionGate,
} from "./guards.js";
import { groupModelStockRemaining } from "./segments.js";
import type { ReforgerRecipientState } from "./types.js";

const EPS = 1e-9;

export interface ReforgerModelProgress {
  model: string;
  target: number;
  issued: number;
  actual: number;
  shortfall: number;
  issuedPercent: number;
  airliftTarget: number;
}

export interface ReforgerUnitView {
  planVersion: string;
  unitId: string;
  status:
    | "off-map"
    | "refit"
    | "assembly"
    | "mobilizing"
    | "available"
    | "mobilization-terminated"
    | "blocked";
  arrivalHour: number;
  refitEndHour: number;
  assemblyHour: number;
  availableHour: number;
  arrived: boolean;
  refitComplete: boolean;
  assembled: boolean;
  mobilizationAllowed: boolean;
  actionAllowed: boolean;
  readyHour?: number;
  refitRemainingHours: number;
  assemblyRemainingHours: number;
  issued: Record<string, number>;
  target: Record<string, number>;
  airlift: {
    delivered: boolean;
    remaining: Record<string, number>;
    deliveryHour: number;
  };
  shortageReason?: string;
  gateReason?: string;
  models: ReforgerModelProgress[];
  warnings: string[];
}

function statusFor(
  recipient: ReforgerRecipientState,
  atHour: number,
  gate: ReforgerActionGate,
): ReforgerUnitView["status"] {
  if (atHour < recipient.arrivingHour - EPS) return "off-map";
  if (atHour < recipient.refitEndHour - EPS) return "refit";
  if (atHour < recipient.assemblyHour - EPS) return "assembly";
  if (gate.reason === "mobilization-terminated") return "mobilization-terminated";
  if (gate.reason === "mobilization" || gate.reason === "mobilization-plan-missing") return "mobilizing";
  if (!gate.allowed) return "blocked";
  return "available";
}

export function unitReforgerView(
  state: CampaignState,
  unitIdOrNodeId: string,
  atHour: number = state.hour,
): ReforgerUnitView | undefined {
  const reforger = state.reforger;
  if (!reforger) return undefined;
  const recipient =
    findRecipientByUnit(state, unitIdOrNodeId) ??
    findRecipientByNode(state, unitIdOrNodeId);
  if (!recipient) return undefined;
  const gate = reforgerGateAt(state, recipient, atHour);
  const status = statusFor(recipient, atHour, gate);
  const planRecipient = reforger.plan.recipients.find(
    (item) => item.unitId === recipient.unitId,
  );
  const unit = state.units[recipient.unitId];
  const models: ReforgerModelProgress[] = Object.keys(recipient.target)
    .sort()
    .map((model) => {
      const target = recipient.target[model] ?? 0;
      const issued = recipient.issued[model] ?? 0;
      const actual = unit?.equipment[model] ?? 0;
      return {
        model,
        target,
        issued,
        actual: recipient.arrived && unit ? actual : 0,
        shortfall: Math.max(0, target - issued),
        issuedPercent: target > 0 ? Math.round((issued / target) * 1000) / 10 : 100,
        airliftTarget: planRecipient?.channels.airlift[model] ?? 0,
      };
    });
  const warnings: string[] = [];
  if (status === "refit") warnings.push("换装期间只允许被动受损与接装，禁止提前动员或投入行动。");
  if (status === "assembly") warnings.push("换装已结束，集结尚未完成；集结与必要动员完成后方可主动行动。");
  if (status === "mobilizing") warnings.push("换装已结束，必要动员尚未完成。");
  if (status === "mobilization-terminated") warnings.push("动员已中止，需裁判复核后方可行动。");
  if (models.some((item) => item.issued > item.actual)) {
    warnings.push("已领用装备存在战损，实有低于累计已发。");
  }
  if (recipient.shortageReason && atHour >= recipient.refitEndHour - EPS) {
    warnings.push(
      recipient.shortageReason === "depot-empty"
        ? "仓库已空，换装按时以缺装结束。"
        : "仓库余量不足，换装按时以缺装结束。",
    );
  }
  const issued: Record<string, number> = {};
  for (const [model, count] of Object.entries(recipient.issued)) {
    if (count > 0) issued[model] = count;
  }
  const issuedTotal = models.reduce((sum, item) => sum + item.issued, 0);
  const targetTotal = models.reduce((sum, item) => sum + item.target, 0);
  return {
    planVersion: reforger.planVersion,
    unitId: recipient.unitId,
    status,
    arrivalHour: recipient.arrivingHour,
    refitEndHour: recipient.refitEndHour,
    assemblyHour: recipient.assemblyHour,
    availableHour: recipient.availableHour,
    arrived: atHour >= recipient.arrivingHour - EPS,
    refitComplete: atHour >= recipient.refitEndHour - EPS,
    assembled: atHour >= recipient.assemblyHour - EPS,
    mobilizationAllowed: gate.mobilizeAllowed,
    actionAllowed: gate.allowed,
    ...(gate.readyHour !== undefined ? { readyHour: gate.readyHour } : {}),
    refitRemainingHours: Math.max(0, recipient.refitEndHour - Math.max(atHour, recipient.arrivingHour)),
    assemblyRemainingHours: Math.max(0, recipient.assemblyHour - Math.max(atHour, recipient.refitEndHour)),
    issued,
    target: { ...recipient.target },
    airlift: {
      delivered: recipient.airlift.delivered,
      remaining: { ...recipient.airlift.remaining },
      deliveryHour: recipient.airliftDeliveryHour,
    },
    ...(recipient.shortageReason && atHour >= recipient.refitEndHour - EPS
      ? { shortageReason: recipient.shortageReason }
      : {}),
    ...(gate.reason ? { gateReason: gate.reason } : {}),
    models: models.map((item) => ({
      ...item,
      // expose summary only; totals are intentionally model-specific
    })),
    warnings,
    ...(issuedTotal >= 0 && targetTotal >= 0 ? {} : {}),
  };
}

export function publicReforgerSites(state: CampaignState) {
  const reforger = state.reforger;
  if (!reforger) return [];
  return reforger.plan.sites
    .map((site) => ({
      siteId: site.id,
      name: site.name,
      town: site.town,
      region: site.region,
      location: { ...site.location },
      locationAccuracy: site.locationAccuracy,
      era: site.era,
      estimate: site.estimate,
      selectable: site.selectable,
    }))
    .sort((a, b) => a.siteId.localeCompare(b.siteId));
}

export function reforgerModelSummary(state: CampaignState, side: Side, atHour: number) {
  const reforger = state.reforger;
  if (!reforger) return [];
  const output: Array<Record<string, unknown>> = [];
  for (const group of reforger.plan.groups) {
    if (group.side !== side) continue;
    const recipients = Object.values(reforger.recipients).filter(
      (recipient) => recipient.groupId === group.groupId,
    );
    const models = new Set<string>();
    for (const recipient of recipients) {
      for (const model of Object.keys(recipient.target)) models.add(model);
    }
    for (const model of [...models].sort()) {
      const targetTotal = recipients.reduce(
        (sum, recipient) => sum + (recipient.target[model] ?? 0),
        0,
      );
      const remaining = groupModelStockRemaining(state, group.groupId, model);
      const initialTotal = group.siteIds.reduce(
        (sum, siteId) =>
          sum + (reforger.depots[siteId]?.models[model]?.initial ?? 0),
        0,
      );
      const issuedTotal = recipients.reduce(
        (sum, recipient) => sum + (recipient.issued[model] ?? 0),
        0,
      );
      output.push({
        groupId: group.groupId,
        model,
        targetTotal,
        initialTotal,
        remaining,
        issuedTotal,
        coverageRatio: targetTotal > 0 ? remaining / targetTotal : 1,
        coveragePercent: targetTotal > 0 ? Math.round((remaining / targetTotal) * 1000) / 10 : 100,
        remainingOfInitialRatio: initialTotal > 0 ? remaining / initialTotal : 1,
        remainingOfInitialPercent:
          initialTotal > 0 ? Math.round((remaining / initialTotal) * 1000) / 10 : 0,
        issuedPercent:
          targetTotal > 0 ? Math.round((issuedTotal / targetTotal) * 1000) / 10 : 100,
        atHour,
      });
    }
  }
  return output;
}

export function projectReforgerForSeat(
  state: CampaignState,
  seat: SeatId,
  atHour: number = state.hour,
): Record<string, unknown> | undefined {
  const reforger = state.reforger;
  if (!reforger) return undefined;
  const side = seatSide(seat);
  const sites = publicReforgerSites(state);
  const base = {
    planVersion: reforger.planVersion,
    side,
    sites: sites.map((site) => ({ ...site })),
  };
  const ownSide = side === "blue";
  if (!ownSide) {
    // Enemy only receives site locations; no balances, progress, targets or recipients.
    return base;
  }
  const groupIds = new Set(
    reforger.plan.groups.filter((group) => group.side === side).map((group) => group.groupId),
  );
  const depots = reforger.plan.sites
    .filter((site) => {
      const group = reforger.plan.groups.find((item) => item.siteIds.includes(site.id));
      return !group || group.side === side;
    })
    .map((site) => {
      const depot = reforger.depots[site.id];
      const models: Record<string, Record<string, number>> = {};
      for (const [model, modelState] of Object.entries(depot?.models ?? {})) {
        models[model] = {
          initial: modelState.initial,
          remaining: modelState.remaining,
          destroyed: modelState.destroyed,
          alliedDrawn: modelState.alliedDrawn,
          reforgerIssued: modelState.reforgerIssued,
          residual: modelState.residual,
        };
      }
      return {
        siteId: site.id,
        name: site.name,
        town: site.town,
        region: site.region,
        location: { ...site.location },
        locationAccuracy: site.locationAccuracy,
        warehouseCount: site.warehouseCount,
        weight: site.weight,
        weightBasis: site.weightBasis,
        era: site.era,
        estimate: site.estimate,
        selectable: site.selectable,
        models,
      };
    })
    .sort((a, b) => a.siteId.localeCompare(b.siteId));
  const recipients = Object.values(reforger.recipients)
    .filter((recipient) => groupIds.has(recipient.groupId))
    .sort((a, b) => a.unitId.localeCompare(b.unitId))
    .map((recipient) => {
      const view = unitReforgerView(state, recipient.unitId, atHour);
      const planRecipient = reforger.plan.recipients.find(
        (item) => item.unitId === recipient.unitId,
      );
      return {
        unitId: recipient.unitId,
        name: planRecipient?.name ?? recipient.unitId,
        nodeId: recipient.nodeId,
        ...(view ?? {}),
      };
    });
  const airliftInTransit = Object.values(reforger.recipients)
    .filter((recipient) => groupIds.has(recipient.groupId))
    .map((recipient) => ({
      unitId: recipient.unitId,
      delivered: recipient.airlift.delivered,
      deliveryHour: recipient.airliftDeliveryHour,
      remaining: { ...recipient.airlift.remaining },
    }))
    .filter((item) => !item.delivered || Object.values(item.remaining).some((value) => value > 0));
  return {
    ...base,
    depots,
    recipients,
    models: reforgerModelSummary(state, side, atHour),
    airliftInTransit,
    alliedReceiverIds: reforger.plan.alliedReceivers
      .filter((receiver) => !receiver.side || receiver.side === side)
      .map((receiver) => receiver.nodeId)
      .sort(),
  };
}

export function reforgerVisibleSitesForSide(state: CampaignState, side: Side) {
  const reforger = state.reforger;
  if (!reforger) return [];
  if (side === "blue") return publicReforgerSites(state);
  return publicReforgerSites(state);
}
