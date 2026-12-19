import type { CampaignState } from "../model/campaign.js";
import type { Side } from "../model/types.js";
import { isSide } from "../model/types.js";
import { TrialError } from "../simulation/errors.js";
import type { OrderAction, FrozenOrders } from "../orders/types.js";
import { fromGameSeconds, toGameSeconds, validatePointTime } from "../simulation/r1-time.js";
import type { R1RulingRecord, R1StrikeExtension } from "../simulation/r1-types.js";
import type { RefereeInput, StrikeInput, TimeWindow } from "../simulation/types.js";
import type {
  ReforgerAlliedDrawRecord,
  ReforgerDepotDamageRecord,
  ReforgerState,
} from "./types.js";
import { applyStockDeltaToFormation, directStockOfFormationNode } from "../mobilization/progress.js";
import { refreshSegmentsAfterExternalChange } from "./segments.js";
import { assertAlliedDrawParams, extractActionParams } from "./allied-draw.js";

export interface PreparedReforgerEvent {
  eventId: string;
  type: "depotDamage" | "alliedDraw";
  side: Side;
  depotId: string;
  effectiveHour: number;
  sourceRef: string;
  rulingVersion?: number | string;
  eventKind?: string;
  actionId?: string;
  orderRef?: string;
  rulingRef?: string;
  launcherUnitId?: string;
  resourceRefs?: string[];
  basis?: string;
  damageRateBps?: number;
  model?: string;
  quantity?: number;
  receivingNodeId?: string;
  phase?: string;
  inactive?: boolean;
  origin: "explicit" | "strike";
}

export interface ReforgerEventContext {
  state: CampaignState;
  window: TimeWindow;
  rulings: R1RulingRecord[];
  frozenOrders?: FrozenOrders;
  actionLookup: Map<string, { decision: { seat: string }; action: OrderAction }>;
  strikes: Array<StrikeInput & R1StrikeExtension>;
  interceptions: Array<Record<string, unknown>>;
  airShares: Array<{ shareId: string; sorties: number }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function stringField(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function numberField(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return undefined;
}

function resolvedEffectiveHour(
  raw: Record<string, unknown>,
  record: { effectiveHour?: number; startHour?: number; endHour?: number },
  window: TimeWindow,
  label: string,
): number {
  const effectiveSecond = numberField(raw.effectiveSecond);
  let value =
    effectiveSecond !== undefined
      ? fromGameSeconds(effectiveSecond)
      : numberField(raw.effectiveHour, record.effectiveHour, raw.endHour, record.endHour, raw.startHour, record.startHour);
  if (value === undefined) {
    throw new TrialError("INVALID_EVENT", "summary", `${label} 缺少生效时刻`, {
      missing: [`events.${label}.effectiveHour`],
    });
  }
  validatePointTime(value, window, "summary", { allowWindowEnd: true });
  value = fromGameSeconds(toGameSeconds(value));
  return value;
}

function rateToBps(raw: Record<string, unknown>): number | undefined {
  const direct = numberField(raw.damageRateBps, raw.rateBps, raw.depotDamageRateBps);
  if (direct !== undefined) return direct;
  const basisPoints = raw.damageRateBps;
  if (basisPoints !== undefined) return Number(basisPoints);
  const fraction = numberField(raw.damageRate, raw.destructionRate);
  if (fraction !== undefined) return fraction <= 1 ? Math.round(fraction * 10000) : Math.round(fraction);
  const percent = numberField(raw.destructionPercent, raw.damagePercent);
  if (percent !== undefined) return Math.round(percent * 100);
  return undefined;
}

function normalizeExplicitEvent(
  raw: Record<string, unknown>,
  record: {
    eventId: string;
    type: string;
    effectiveHour: number;
    startHour: number;
    endHour: number;
    actionId?: string;
    payload?: Record<string, unknown>;
  },
  window: TimeWindow,
): PreparedReforgerEvent {
  const type = String(record.type);
  if (type !== "depotDamage" && type !== "alliedDraw") {
    throw new TrialError("INVALID_EVENT", "summary", `未知返德者事件类型：${type}`);
  }
  const payload = isRecord(record.payload) ? record.payload : {};
  const merged = { ...payload, ...raw };
  const eventId = record.eventId;
  const sideRaw = stringField(merged.side, payload.side);
  if (!sideRaw || !isSide(sideRaw)) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者事件 ${eventId} 缺少有效方别`, {
      missing: [`events.${eventId}.side`],
    });
  }
  const side = sideRaw as Side;
  const depotId = stringField(merged.depotId, merged.depot, merged.siteId, payload.depotId, payload.siteId);
  if (!depotId) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者事件 ${eventId} 缺少仓库编号`, {
      missing: [`events.${eventId}.depotId`],
    });
  }
  const effectiveHour = resolvedEffectiveHour(merged, record, window, eventId);
  const actionId = stringField(merged.actionId, record.actionId, payload.actionId);
  const basis = stringField(merged.basis, payload.basis);
  const rulingVersion = merged.rulingVersion ?? payload.rulingVersion;
  if (type === "depotDamage") {
    const sourceRef = stringField(
      merged.sourceRef,
      merged.sourceEventId,
      merged.attackTaskRef,
      merged.sourceActionId,
      actionId,
      merged.rulingRef,
      merged.sourceRefKey,
    );
    if (!sourceRef) {
      throw new TrialError("NEEDS_RULING", "summary", `仓库损毁事件 ${eventId} 缺少攻击任务或裁定来源`, {
        missing: [`events.${eventId}.sourceRef`],
      });
    }
    const damageRateBps = rateToBps(merged);
    if (damageRateBps === undefined) {
      throw new TrialError("NEEDS_RULING", "summary", `仓库损毁事件 ${eventId} 缺少损毁率`, {
        missing: [`events.${eventId}.damageRateBps`],
      });
    }
    if (!Number.isInteger(damageRateBps) || damageRateBps < 0 || damageRateBps > 10000) {
      throw new TrialError("INVALID_RULING", "summary", `仓库损毁率必须为 0..10000 基点整数：${eventId}`, {
        details: { eventId, damageRateBps },
      });
    }
    const outcome = stringField(merged.outcome, payload.outcome)?.toLowerCase();
    const inactive =
      damageRateBps === 0 ||
      !!outcome && [
        "missed", "miss", "no-damage", "none", "observation",
        "cancelled", "canceled", "aborted", "intercepted", "fully-intercepted",
      ].includes(outcome);
    const launcherUnitId = stringField(
      merged.launcherUnitId,
      merged.launcherId,
      merged.sourceUnitId,
      payload.launcherUnitId,
      payload.launcherId,
      payload.sourceUnitId,
    );
    const rawResourceRefs = merged.resourceRefs ?? payload.resourceRefs;
    const resourceRefs = Array.isArray(rawResourceRefs)
      ? rawResourceRefs.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : undefined;
    return {
      eventId,
      type,
      side,
      depotId,
      effectiveHour,
      sourceRef,
      ...(rulingVersion !== undefined ? { rulingVersion: rulingVersion as number | string } : {}),
      ...(stringField(merged.eventKind, merged.sourceKind, merged.kind, payload.eventKind)
        ? { eventKind: stringField(merged.eventKind, merged.sourceKind, merged.kind, payload.eventKind) }
        : {}),
      ...(actionId ? { actionId } : {}),
      ...(stringField(merged.rulingRef, payload.rulingRef)
        ? { rulingRef: stringField(merged.rulingRef, payload.rulingRef) }
        : {}),
      ...(basis ? { basis } : {}),
      ...(launcherUnitId ? { launcherUnitId } : {}),
      ...(resourceRefs !== undefined ? { resourceRefs } : {}),
      damageRateBps,
      ...(inactive ? { inactive: true } : {}),
      origin: "explicit",
    };
  }
  const orderRef = stringField(
    merged.orderRef,
    merged.authorizationRef,
    merged.sourceActionId,
    actionId,
    merged.sourceRef,
    payload.orderRef,
    payload.authorizationRef,
  );
  if (!orderRef) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${eventId} 缺少授权令引用`, {
      missing: [`events.${eventId}.orderRef`],
    });
  }
  const receivingNodeId = stringField(
    merged.receivingNodeId,
    merged.receiverNodeId,
    merged.receiverNode,
    merged.receivingNode,
    payload.receivingNodeId,
    payload.receiverNodeId,
  );
  if (!receivingNodeId) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${eventId} 缺少接收节点`, {
      missing: [`events.${eventId}.receivingNodeId`],
    });
  }
  const model = stringField(merged.model, merged.equipmentModel, payload.model, payload.equipmentModel);
  if (!model) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${eventId} 缺少装备型号`, {
      missing: [`events.${eventId}.model`],
    });
  }
  const quantity = numberField(merged.quantity, merged.amount, payload.quantity, payload.amount);
  if (quantity === undefined || !Number.isInteger(quantity) || quantity <= 0) {
    throw new TrialError("INVALID_RULING", "summary", `盟军提领数量必须为正整数：${eventId}`, {
      details: { eventId, quantity },
    });
  }
  return {
    eventId,
    type,
    side,
    depotId,
    effectiveHour,
    sourceRef: orderRef,
    ...(rulingVersion !== undefined ? { rulingVersion: rulingVersion as number | string } : {}),
    ...(actionId || orderRef ? { actionId: actionId ?? orderRef, orderRef } : {}),
    ...(stringField(merged.rulingRef, payload.rulingRef)
      ? { rulingRef: stringField(merged.rulingRef, payload.rulingRef) }
      : {}),
    ...(basis ? { basis } : {}),
    model,
    quantity,
    receivingNodeId,
    origin: "explicit",
  };
}

function strikeEffectiveHour(strike: StrikeInput & R1StrikeExtension, window: TimeWindow): number {
  const raw = strike.effectiveHour ?? strike.endHour ?? strike.startHour;
  return fromGameSeconds(validatePointTime(raw, window, "3C", { allowWindowEnd: true }));
}

function strikeDepotId(strike: StrikeInput & R1StrikeExtension): string | undefined {
  const kind = strike.targetKind ?? strike.target?.kind;
  const explicit = strike.targetDepotId ?? (isRecord(strike.target) ? stringField(strike.target.depotId, strike.target.id) : undefined);
  if (kind === "depot" || explicit) return explicit ?? strike.targetId;
  return undefined;
}

export function extractStrikeDepotEvents(
  context: ReforgerEventContext,
): PreparedReforgerEvent[] {
  if (!context.state.reforger) return [];
  const output: PreparedReforgerEvent[] = [];
  const seenSources = new Set<string>();
  for (const strike of context.strikes) {
    const depotId = strikeDepotId(strike);
    if (!depotId) continue;
    if (!context.state.reforger.depots[depotId]) continue;
    const status = String(strike.status ?? "completed").toLowerCase();
    const outcome = String(strike.outcome ?? "").toLowerCase();
    if (
      strike.cancelledBeforeStart ||
      ["cancelled", "canceled", "aborted"].includes(status) ||
      ["missed", "miss", "no-damage", "none", "observation", "cancelled", "canceled", "aborted", "intercepted", "fully-intercepted"].includes(outcome)
    ) {
      continue;
    }
    const explicitFlown = strike.flownSorties ?? strike.actualSorties;
    if (explicitFlown === 0) continue;
    const shareSorties = context.airShares
      .filter((share) => (strike.shareIds ?? []).includes(share.shareId))
      .reduce((sum, share) => sum + share.sorties, 0);
    const effectiveSorties = explicitFlown ?? (shareSorties > 0 ? shareSorties : 1);
    const refs = new Set([
      ...(strike.interceptionRefs ?? []),
      ...(strike.interceptionIds ?? []),
    ]);
    let fullIntercepted = false;
    for (const interception of context.interceptions) {
      if (!isRecord(interception)) continue;
      const id = stringField(interception.interceptionId);
      if (!id) continue;
      const targetsStrike =
        interception.targetEventId === strike.id ||
        (strike.actionId !== undefined && interception.targetActionId === strike.actionId) ||
        refs.has(id);
      if (!targetsStrike) continue;
      const losses = isRecord(interception.losses) ? interception.losses : undefined;
      const aircraft = numberField(losses?.aircraft) ?? 0;
      if (
        interception.fullyIntercepted === true ||
        ["full", "all", "intercepted"].includes(String(interception.outcome ?? "").toLowerCase()) ||
        (aircraft > 0 && effectiveSorties > 0 && aircraft >= effectiveSorties)
      ) {
        fullIntercepted = true;
        break;
      }
    }
    if (fullIntercepted) continue;
    const damage = isRecord(strike.damage) ? strike.damage : undefined;
    if (damage?.status === "none") continue;
    const rawRate = rateToBps({
      ...(damage ?? {}),
      ...(strike.depotDamageRateBps !== undefined ? { damageRateBps: strike.depotDamageRateBps } : {}),
      ...(strike.damage?.damageRateBps !== undefined ? { damageRateBps: strike.damage.damageRateBps } : {}),
    });
    const rateBps = rawRate ?? (damage?.status === "destroyed" ? 10000 : undefined);
    if (rateBps === undefined) {
      throw new TrialError("NEEDS_RULING", "summary", `空袭 ${strike.id} 命中仓库缺少损毁率`, {
        missing: [`strikes.${strike.id}.damage.damageRateBps`],
      });
    }
    if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) {
      throw new TrialError("INVALID_RULING", "3C", `空袭 ${strike.id} 仓库损毁率无效`, {
        details: { strikeId: strike.id, rateBps },
      });
    }
    const sourceRef = `strike:${strike.id}`;
    if (seenSources.has(sourceRef)) {
      throw new TrialError("DUPLICATE_EFFECT", "3C", `空袭 ${strike.id} 重复生成仓库损毁事件`, {
        details: { sourceRef },
      });
    }
    seenSources.add(sourceRef);
    output.push({
      eventId: `depot-damage:${strike.id}`,
      type: "depotDamage",
      side: strike.side,
      depotId,
      effectiveHour: strikeEffectiveHour(strike, context.window),
      sourceRef,
      eventKind: "strike",
      ...(strike.rulingVersion !== undefined ? { rulingVersion: strike.rulingVersion } : {}),
      ...(strike.actionId ? { actionId: strike.actionId } : {}),
      ...(strike.basis ? { basis: strike.basis } : {}),
      damageRateBps: rateBps,
      phase: "3C",
      origin: "strike",
    });
  }
  return output;
}

function validateDepotAndSide(
  state: CampaignState,
  depotId: string,
  side: Side,
): { depotSide: Side } {
  const reforger = state.reforger;
  if (!reforger) {
    throw new TrialError("INVALID_RULING", "summary", "当前战局未启用返德者仓库");
  }
  const site = reforger.plan.sites.find((item) => item.id === depotId);
  if (!site || !reforger.depots[depotId]) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者事件引用未知仓库 ${depotId}`, {
      missing: [`reforger.sites.${depotId}`],
    });
  }
  const group = reforger.plan.groups.find((item) => item.siteIds.includes(depotId));
  const depotSide = group?.side ?? "blue";
  if (side === depotSide) {
    throw new TrialError("INVALID_RULING", "summary", `不能由 ${side} 方攻击或提领本方仓库 ${depotId}`, {
      details: { depotId, side },
    });
  }
  return { depotSide };
}

export function validatePreparedEvent(
  event: PreparedReforgerEvent,
  context: ReforgerEventContext,
): void {
  const { state } = context;
  if (event.type === "depotDamage") {
    validateDepotAndSide(state, event.depotId, event.side);
    if (event.inactive) {
      if (!event.sourceRef) {
        throw new TrialError("NEEDS_RULING", "summary", `损毁事件 ${event.eventId} 缺少来源`, {
          missing: [`events.${event.eventId}.sourceRef`],
        });
      }
      return;
    }
    const actionRef = event.actionId;
    let actionFound = false;
    if (actionRef) {
      const found = context.actionLookup.get(actionRef);
      if (!found) {
        throw new TrialError("NEEDS_RULING", "summary", `袭仓意图引用未知命令事项 ${actionRef}`, {
          missing: [`orders.${actionRef}`],
        });
      }
      actionFound = true;
      if (found.decision.seat.startsWith("red:") !== (event.side === "red")) {
        throw new TrialError("INVALID_RULING", "summary", `袭仓事件 ${event.eventId} 与签发席位阵营不符`, {
          details: { eventId: event.eventId, side: event.side, seat: found.decision.seat },
        });
      }
      const targetDepot = stringField(
        found.action.targetId,
        (found.action.parameters as Record<string, unknown> | undefined)?.depotId,
        (found.action.parameters as Record<string, unknown> | undefined)?.depot,
      );
      if (targetDepot && targetDepot !== event.depotId) {
        throw new TrialError("INVALID_RULING", "summary", `袭仓事件 ${event.eventId} 目标与命令不符`, {
          details: { eventId: event.eventId, depotId: event.depotId, targetDepot },
        });
      }
    }
    const strikeRef = event.sourceRef.startsWith("strike:")
      ? event.sourceRef.slice("strike:".length)
      : event.sourceRef;
    const linkedStrike = context.strikes.find((strike) => strike.id === strikeRef);
    const matchingStrike = linkedStrike !== undefined;
    if (linkedStrike) {
      const status = String(linkedStrike.status ?? "completed").toLowerCase();
      const outcome = String(linkedStrike.outcome ?? "").toLowerCase();
      if (
        linkedStrike.cancelledBeforeStart ||
        ["cancelled", "canceled", "aborted"].includes(status) ||
        [
          "missed", "miss", "no-damage", "none", "observation",
          "cancelled", "canceled", "aborted", "intercepted", "fully-intercepted",
        ].includes(outcome)
      ) {
        event.inactive = true;
      }
    }
    if (!matchingStrike && !actionFound) {
      const ruling = event.rulingRef
        ? context.rulings.find((item) => item.rulingId === event.rulingRef)
        : undefined;
      if (event.rulingRef && !ruling) {
        throw new TrialError("NEEDS_RULING", "summary", `损毁事件 ${event.eventId} 引用未知裁定 ${event.rulingRef}`, {
          missing: [`rulings.${event.rulingRef}`],
        });
      }
      const requiresRuling =
        event.eventKind?.toLowerCase().includes("missile") === true ||
        event.sourceRef.startsWith("missile") ||
        event.eventKind?.toLowerCase().includes("ruling") === true;
      if (requiresRuling && !ruling) {
        throw new TrialError("NEEDS_RULING", "summary", `导弹毁仓事件 ${event.eventId} 缺少受限裁定记录`, {
          missing: [`events.${event.eventId}.rulingRef`],
        });
      }
      if (requiresRuling && event.sourceRef.startsWith("strike:")) {
        throw new TrialError("INVALID_RULING", "summary", `导弹毁仓事件 ${event.eventId} 不得借用空袭份额`, {
          details: { eventId: event.eventId, sourceRef: event.sourceRef },
        });
      }
      if (requiresRuling && event.resourceRefs !== undefined && event.resourceRefs.length === 0) {
        throw new TrialError("NEEDS_RULING", "summary", `导弹毁仓事件 ${event.eventId} 缺少资源依据`, {
          missing: [`events.${event.eventId}.resourceRefs`],
        });
      }
      if (event.launcherUnitId) {
        const launcher =
          state.units[event.launcherUnitId] ??
          state.formations.nodes.find((node) => node.id === event.launcherUnitId);
        const launcherSide = launcher
          ? "side" in launcher
            ? launcher.side
            : undefined
          : undefined;
        if (!launcher) {
          throw new TrialError("NEEDS_RULING", "summary", `导弹毁仓事件 ${event.eventId} 引用未知发射方`, {
            missing: [`events.${event.eventId}.launcherUnitId`],
          });
        }
        if (launcherSide && launcherSide !== event.side) {
          throw new TrialError("INVALID_RULING", "summary", `导弹毁仓事件 ${event.eventId} 发射方阵营不符`, {
            details: { eventId: event.eventId, side: event.side, launcherSide },
          });
        }
      }
      if (!ruling) {
        throw new TrialError("NEEDS_RULING", "summary", `仓库损毁事件 ${event.eventId} 缺少有效任务或裁定依据`, {
          missing: [`events.${event.eventId}.rulingRef`],
        });
      }
      if (event.rulingVersion !== undefined && String(event.rulingVersion) !== String(ruling.version)) {
        throw new TrialError("INVALID_RULING", "summary", `损毁事件 ${event.eventId} 裁定版本不匹配`, {
          details: { eventId: event.eventId, rulingVersion: event.rulingVersion, actual: ruling.version },
        });
      }
    }
    if (!event.basis && !event.rulingRef && !matchingStrike && !actionFound) {
      throw new TrialError("NEEDS_RULING", "summary", `仓库损毁事件 ${event.eventId} 缺少裁定依据`, {
        missing: [`events.${event.eventId}.basis`],
      });
    }
    return;
  }
  // alliedDraw: must not be launched by enemy; side matches depot group side.
  const reforger = state.reforger!;
  const site = reforger.plan.sites.find((item) => item.id === event.depotId);
  if (!site || !reforger.depots[event.depotId]) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领引用未知仓库 ${event.depotId}`, {
      missing: [`reforger.sites.${event.depotId}`],
    });
  }
  const group = reforger.plan.groups.find((item) => item.siteIds.includes(event.depotId));
  if (group && group.side !== event.side) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${event.eventId} 越权或方别不符`, {
      missing: [`events.${event.eventId}.side`],
      details: { eventId: event.eventId, side: event.side, depotSide: group.side },
    });
  }
  const actionRef = event.orderRef ?? event.actionId;
  if (!actionRef) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${event.eventId} 缺少授权令`, {
      missing: [`events.${event.eventId}.orderRef`],
    });
  }
  const found = context.actionLookup.get(actionRef);
  if (!found) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${event.eventId} 引用未知授权令 ${actionRef}`, {
      missing: [`orders.${actionRef}`],
    });
  }
  const decisionSide = found.decision.seat.startsWith("red:") ? "red" : "blue";
  if (decisionSide !== event.side) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领事件 ${event.eventId} 与签发席位阵营不符`, {
      details: { eventId: event.eventId, seat: found.decision.seat, side: event.side },
    });
  }
  if (!found.decision.seat.endsWith(":hq")) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领授权令 ${actionRef} 必须由总部席签发`, {
      missing: [`events.${event.eventId}.orderRef`],
      details: { seat: found.decision.seat },
    });
  }
  const params = extractActionParams(found.action);
  if (params.depotId && params.depotId !== event.depotId) {
    throw new TrialError("INVALID_RULING", "summary", `盟军提领事件 ${event.eventId} 仓库与授权令不符`);
  }
  if (params.model && params.model !== event.model) {
    throw new TrialError("INVALID_RULING", "summary", `盟军提领事件 ${event.eventId} 型号与授权令不符`);
  }
  if (params.quantity !== undefined && params.quantity !== event.quantity) {
    throw new TrialError("INVALID_RULING", "summary", `盟军提领事件 ${event.eventId} 数量与授权令不符`);
  }
  if (params.receivingNodeId && params.receivingNodeId !== event.receivingNodeId) {
    throw new TrialError("INVALID_RULING", "summary", `盟军提领事件 ${event.eventId} 接收节点与授权令不符`);
  }
  assertAlliedDrawParams(state, {
    depotId: event.depotId,
    model: event.model!,
    quantity: event.quantity!,
    receivingNodeId: event.receivingNodeId!,
  });
}

export function collectPreparedReforgerEvents(
  rawEvents: Array<{ record: { eventId: string; type: string; effectiveHour: number; startHour: number; endHour: number; actionId?: string; payload?: Record<string, unknown> }; raw?: Record<string, unknown> }>,
  context: ReforgerEventContext,
): PreparedReforgerEvent[] {
  const output: PreparedReforgerEvent[] = [];
  const ids = new Set<string>();
  for (const item of rawEvents) {
    const type = item.record.type;
    if (type !== "depotDamage" && type !== "alliedDraw") continue;
    if (item.record.eventId && ids.has(item.record.eventId)) {
      throw new TrialError("DUPLICATE_EVENT", "summary", `事件编号重复：${item.record.eventId}`);
    }
    const raw = { ...(item.raw ?? {}), ...(item.record.payload ?? {}) };
    const event = normalizeExplicitEvent(
      { ...raw, ...(item.raw ?? {}), payload: item.record.payload },
      item.record,
      context.window,
    );
    validatePreparedEvent(event, context);
    ids.add(event.eventId);
    output.push(event);
  }
  for (const event of extractStrikeDepotEvents(context)) {
    validatePreparedEvent(event, context);
    if (ids.has(event.eventId)) {
      throw new TrialError("DUPLICATE_EVENT", "3C", `事件编号重复：${event.eventId}`);
    }
    ids.add(event.eventId);
    output.push(event);
  }
  // Unique source references within the round.
  const sourceSeen = new Map<string, string>();
  for (const event of output) {
    if (!event.sourceRef) continue;
    const existing = sourceSeen.get(event.sourceRef);
    if (existing && existing !== event.eventId) {
      throw new TrialError("DUPLICATE_EFFECT", "summary", `同一来源被重复用于多个仓库事件：${event.sourceRef}`, {
        details: { sourceRef: event.sourceRef, eventIds: [existing, event.eventId] },
      });
    }
    sourceSeen.set(event.sourceRef, event.eventId);
  }
  return output.sort(
    (a, b) =>
      a.effectiveHour - b.effectiveHour ||
      a.eventId.localeCompare(b.eventId),
  );
}

export interface ApplyReforgerEventResult {
  status: "applied" | "duplicate" | "ignored";
  record?: ReforgerDepotDamageRecord | ReforgerAlliedDrawRecord;
}

function checkIdempotency(state: CampaignState, event: PreparedReforgerEvent): boolean {
  const reforger = state.reforger!;
  if (reforger.appliedEvents[event.eventId]) return true;
  const existing = reforger.appliedSourceRefs[event.sourceRef];
  if (existing && existing !== event.eventId) {
    throw new TrialError("DUPLICATE_EFFECT", "summary", `同一来源被重复核销：${event.sourceRef}`, {
      details: { sourceRef: event.sourceRef, existingEventId: existing, eventId: event.eventId },
    });
  }
  return false;
}

function markApplied(state: CampaignState, event: PreparedReforgerEvent): void {
  const reforger = state.reforger!;
  reforger.appliedEvents[event.eventId] = {
    eventId: event.eventId,
    type: event.type,
    sourceRef: event.sourceRef,
    effectiveHour: event.effectiveHour,
    depotId: event.depotId,
    ...(event.rulingVersion !== undefined ? { rulingVersion: event.rulingVersion } : {}),
    ...(event.eventKind ? { eventKind: event.eventKind } : {}),
    ...(event.model ? { model: event.model } : {}),
    ...(event.quantity !== undefined ? { quantity: event.quantity } : {}),
    ...(event.receivingNodeId ? { receivingNodeId: event.receivingNodeId } : {}),
    atHour: event.effectiveHour,
  };
  reforger.appliedSourceRefs[event.sourceRef] = event.eventId;
}

export function applyPreparedEvent(
  state: CampaignState,
  event: PreparedReforgerEvent,
  options: { refreshSegments?: boolean } = {},
): ApplyReforgerEventResult {
  const reforger = state.reforger;
  if (!reforger) throw new TrialError("INVALID_RULING", "summary", "未启用返德者仓库");
  if (checkIdempotency(state, event)) return { status: "duplicate" };
  if (event.type === "depotDamage") {
    const depot = reforger.depots[event.depotId]!;
    const deltas: ReforgerDepotDamageRecord["deltas"] = [];
    let beforeTotal = 0;
    let afterTotal = 0;
    let destroyedTotal = 0;
    const rate = event.damageRateBps ?? 0;
    if (!event.inactive) {
      for (const model of Object.keys(depot.models).sort()) {
        const modelState = depot.models[model]!;
        const before = modelState.remaining;
        beforeTotal += before;
        if (before <= 0) {
          modelState.residual = 0;
          afterTotal += 0;
          continue;
        }
        if (rate <= 0) {
          afterTotal += before;
          continue;
        }
        const numerator = before * rate + modelState.residual;
        const destroyed = Math.min(before, Math.floor(numerator / 10000));
        const residual = before - destroyed === 0 ? 0 : numerator % 10000;
        modelState.remaining = before - destroyed;
        modelState.destroyed += destroyed;
        modelState.residual = residual;
        destroyedTotal += destroyed;
        afterTotal += modelState.remaining;
        deltas.push({
          model,
          before,
          after: modelState.remaining,
          destroyed,
          residual,
        });
      }
    } else {
      for (const model of Object.keys(depot.models).sort()) {
        const modelState = depot.models[model]!;
        beforeTotal += modelState.remaining;
        afterTotal += modelState.remaining;
        if (modelState.remaining <= 0) modelState.residual = 0;
      }
    }
    const record: ReforgerDepotDamageRecord = {
      eventId: event.eventId,
      type: "depotDamage",
      side: event.side,
      depotId: event.depotId,
      effectiveHour: event.effectiveHour,
      sourceRef: event.sourceRef,
      damageRateBps: rate,
      ...(event.rulingVersion !== undefined ? { rulingVersion: event.rulingVersion } : {}),
      ...(event.eventKind ? { eventKind: event.eventKind } : {}),
      ...(event.phase ? { phase: event.phase } : {}),
      deltas,
      totals: { before: beforeTotal, after: afterTotal, destroyed: destroyedTotal },
    };
    markApplied(state, event);
    if (options.refreshSegments !== false) refreshSegmentsAfterExternalChange(state, event.effectiveHour);
    return { status: event.inactive ? "ignored" : "applied", record };
  }
  // alliedDraw
  const params = {
    depotId: event.depotId,
    model: event.model!,
    quantity: event.quantity!,
    receivingNodeId: event.receivingNodeId!,
  };
  assertAlliedDrawParams(state, params);
  const depot = reforger.depots[event.depotId]!;
  const modelState = depot.models[params.model];
  const remaining = modelState?.remaining ?? 0;
  if (remaining < params.quantity) {
    throw new TrialError("NEEDS_RULING", "summary", `盟军提领超出仓库余量：${event.depotId}/${params.model}`, {
      missing: [`reforger.depots.${event.depotId}.${params.model}.remaining`],
      details: {
        eventId: event.eventId,
        depotId: event.depotId,
        model: params.model,
        requested: params.quantity,
        remaining,
      },
    });
  }
  const receivingNode = state.formations.nodes.find((node) => node.id === params.receivingNodeId)!;
  const receiverBefore = directStockOfFormationNode(receivingNode).equipment[params.model] ?? 0;
  modelState!.remaining -= params.quantity;
  modelState!.alliedDrawn += params.quantity;
  if (modelState!.remaining === 0) modelState!.residual = 0;
  applyStockDeltaToFormation(state, params.receivingNodeId, {
    personnel: 0,
    equipment: { [params.model]: params.quantity },
  });
  const receiverAfter = receiverBefore + params.quantity;
  const record: ReforgerAlliedDrawRecord = {
    eventId: event.eventId,
    type: "alliedDraw",
    side: event.side,
    depotId: event.depotId,
    receivingNodeId: params.receivingNodeId,
    model: params.model,
    quantity: params.quantity,
    effectiveHour: event.effectiveHour,
    sourceRef: event.sourceRef,
    ...(event.orderRef ? { orderRef: event.orderRef } : {}),
    ...(event.rulingVersion !== undefined ? { rulingVersion: event.rulingVersion } : {}),
    ...(event.phase ? { phase: event.phase } : {}),
    depotBefore: remaining,
    depotAfter: modelState!.remaining,
    receiverBefore,
    receiverAfter,
  };
  markApplied(state, event);
  if (options.refreshSegments !== false) refreshSegmentsAfterExternalChange(state, event.effectiveHour);
  return { status: "applied", record };
}
