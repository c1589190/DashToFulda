import type { CampaignState } from "../model/campaign.js";
import { applyLoss as applyFormationLoss } from "../deployment/ledger.js";
import { actionGateForUnit, assertReforgerActionGate } from "../reforger/guards.js";
import { TrialError } from "./errors.js";
import {
  toGameSeconds,
  validatePointTime,
  validateTimeInterval,
  roundHalfEven,
} from "./r1-time.js";
import type {
  DicePairInput,
  R1EffectInput,
  R1EffectRecord,
  R1EventInput,
  R1EventRecord,
  R1OrderReceipt,
  R1Phase,
  R1RulingRecord,
} from "./r1-types.js";
import type { TimeWindow } from "./types.js";

const PHASES: readonly R1Phase[] = ["recon", "3A", "3B", "3C", "natural", "summary"];

export interface R1ReplayContext {
  state: CampaignState;
  openingHour: number;
  window: TimeWindow;
  receipts: Map<string, R1OrderReceipt>;
  effects: R1EffectRecord[];
  events: Map<string, R1EventRecord>;
  rulings: R1RulingRecord[];
  event: R1EventRecord;
  resolveDice?: (eventId: string, purpose: string, input?: DicePairInput) => [number, number];
}

export interface ScheduledR1Event {
  record: R1EventRecord;
  inputEffects?: R1EffectInput[];
  apply?: (context: R1ReplayContext) => void;
}

function eventPhase(value: unknown): R1Phase {
  return typeof value === "string" && (PHASES as readonly string[]).includes(value)
    ? (value as R1Phase)
    : "summary";
}

function normalizeParticipants(raw: R1EventInput["participants"]): R1EventRecord["participants"] {
  if (!Array.isArray(raw)) return undefined;
  return raw.map((item) => ({
    ...(item.side ? { side: item.side } : {}),
    ...(item.unitIds ? { unitIds: [...item.unitIds] } : {}),
    ...(item.shareIds ? { shareIds: [...item.shareIds] } : {}),
  }));
}

export function normalizeEventRecord(
  raw: R1EventInput,
  openingHour: number,
  window: TimeWindow,
  fallbackPhase: R1Phase = "summary",
): R1EventRecord {
  const eventId = raw.eventId ?? raw.id;
  if (typeof eventId !== "string" || !eventId.trim()) {
    throw new TrialError("INVALID_EVENT", fallbackPhase, "事件缺少稳定编号 eventId");
  }
  const startHour = raw.startHour ?? raw.effectiveHour ?? raw.endHour ?? openingHour;
  const endHour = raw.endHour ?? raw.effectiveHour ?? raw.startHour ?? openingHour;
  const effectiveHour = raw.effectiveHour ?? endHour;
  if (
    typeof startHour !== "number" ||
    typeof endHour !== "number" ||
    typeof effectiveHour !== "number" ||
    !Number.isFinite(startHour) ||
    !Number.isFinite(endHour) ||
    !Number.isFinite(effectiveHour)
  ) {
    throw new TrialError("INVALID_EVENT", fallbackPhase, `事件 ${eventId} 时间无效`);
  }
  if (startHour > endHour) {
    throw new TrialError("INVALID_TIME_WINDOW", fallbackPhase, `事件 ${eventId} 起止时间颠倒`);
  }
  if (toGameSeconds(startHour) === toGameSeconds(endHour)) {
    validatePointTime(startHour, window, fallbackPhase, { allowWindowEnd: true });
  } else {
    validateTimeInterval(startHour, endHour, window, fallbackPhase);
  }
  const effectiveSecond = validatePointTime(effectiveHour, window, fallbackPhase, { allowWindowEnd: true });
  if (
    effectiveSecond < toGameSeconds(startHour) ||
    effectiveSecond > toGameSeconds(endHour)
  ) {
    throw new TrialError("INVALID_EVENT", fallbackPhase, `事件 ${eventId} 效果生效时刻不在起止区间`);
  }
  const type = typeof raw.type === "string" && raw.type.trim() ? raw.type.trim() : "custom";
  const reforgerFields = [
    "depotId", "depot", "side", "effectiveSecond", "sourceRef", "sourceEventId",
    "sourceActionId", "attackTaskRef", "rulingRef", "rulingVersion", "damageRateBps",
    "rateBps", "destructionPercent", "damagePercent", "damageRate", "destructionRate",
    "depotDamageRateBps", "eventKind", "sourceKind", "outcome", "orderRef",
    "authorizationRef", "receivingNodeId", "receiverNodeId", "receiverNode",
    "receivingNode", "model", "equipmentModel", "quantity", "amount", "basis", "actionId",
    "launcherUnitId", "launcherId", "sourceUnitId", "resourceRefs", "resourceBasis", "taskRef", "verifiedTaskRef",
  ];
  const extraPayload: Record<string, unknown> = {};
  if (type === "depotDamage" || type === "alliedDraw") {
    for (const key of reforgerFields) {
      const value = (raw as Record<string, unknown>)[key];
      if (value !== undefined) extraPayload[key] = structuredClone(value);
    }
  }
  const mergedPayload = raw.payload || Object.keys(extraPayload).length > 0
    ? { ...(raw.payload ?? {}), ...extraPayload }
    : undefined;
  const record: R1EventRecord = {
    eventId,
    ...(raw.parentEventId ? { parentEventId: raw.parentEventId } : {}),
    ...(raw.actionId ? { actionId: raw.actionId } : {}),
    phase: eventPhase(raw.phase ?? fallbackPhase),
    type,
    startHour,
    endHour,
    effectiveHour,
    ...(raw.location !== undefined ? { location: raw.location } : {}),
    ...(raw.sides ? { sides: [...raw.sides] } : {}),
    ...(raw.participants ? { participants: normalizeParticipants(raw.participants) } : {}),
    dependencies: [...new Set(raw.dependencies ?? [])],
    resourceRefs: [...new Set(raw.resourceRefs ?? [])],
    rulingRefs: [...new Set(raw.rulingRefs ?? [])],
    effects: [],
    reportIds: [...new Set(raw.reportIds ?? [])],
    ...(raw.status ? { status: raw.status } : {}),
    ...(raw.taskId ? { taskId: raw.taskId } : {}),
    ...(raw.resumeTaskId ? { resumeTaskId: raw.resumeTaskId } : {}),
    ...(raw.authorizationVersion !== undefined ? { authorizationVersion: raw.authorizationVersion } : {}),
    ...(raw.ongoing !== undefined ? { ongoing: raw.ongoing } : {}),
    ...(raw.alreadyInProgress !== undefined ? { alreadyInProgress: raw.alreadyInProgress } : {}),
    ...(mergedPayload ? { payload: structuredClone(mergedPayload) } : {}),
  };
  return record;
}

export function normalizeExplicitEvents(
  rawEvents: R1EventInput[] | undefined,
  openingHour: number,
  window: TimeWindow,
): ScheduledR1Event[] {
  if (rawEvents === undefined) return [];
  if (!Array.isArray(rawEvents)) {
    throw new TrialError("INVALID_EVENT", "summary", "事件列表必须为数组");
  }
  return rawEvents.map((raw) => {
    const record = normalizeEventRecord(raw, openingHour, window);
    return {
      record,
      ...(Array.isArray(raw.effects) ? { inputEffects: structuredClone(raw.effects) } : {}),
    };
  });
}

function eventStartSecond(record: R1EventRecord): number {
  return toGameSeconds(record.startHour);
}

function eventEffectiveSecond(record: R1EventRecord): number {
  return toGameSeconds(record.effectiveHour);
}

export function validateEventGraph(events: ScheduledR1Event[]): void {
  const byId = new Map<string, ScheduledR1Event>();
  for (const event of events) {
    const id = event.record.eventId;
    if (byId.has(id)) {
      throw new TrialError("DUPLICATE_EVENT", event.record.phase, `事件编号重复：${id}`, {
        details: { eventIds: [id] },
      });
    }
    byId.set(id, event);
  }
  for (const event of events) {
    const deps = event.record.dependencies;
    for (const dep of deps) {
      if (!byId.has(dep)) {
        throw new TrialError(
          "UNKNOWN_DEPENDENCY",
          event.record.phase,
          `事件 ${event.record.eventId} 引用未知依赖 ${dep}`,
          { details: { eventIds: [event.record.eventId, dep] } },
        );
      }
    }
    if (event.record.parentEventId && !byId.has(event.record.parentEventId)) {
      throw new TrialError(
        "UNKNOWN_DEPENDENCY",
        event.record.phase,
        `事件 ${event.record.eventId} 引用未知父事件`,
        { details: { eventIds: [event.record.eventId, event.record.parentEventId] } },
      );
    }
  }
  // 先检测环，避免把环报成提前引用。
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      const cycle = [...stack.slice(start === -1 ? 0 : start), id];
      throw new TrialError("CIRCULAR_DEPENDENCY", byId.get(id)!.record.phase, "事件依赖形成环", {
        details: { eventIds: cycle },
      });
    }
    visiting.add(id);
    stack.push(id);
    for (const dep of byId.get(id)!.record.dependencies) visit(dep);
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  };
  for (const event of events) visit(event.record.eventId);

  for (const event of events) {
    const startSecond = eventStartSecond(event.record);
    for (const depId of event.record.dependencies) {
      const dep = byId.get(depId)!.record;
      if (eventEffectiveSecond(dep) > startSecond) {
        throw new TrialError(
          "INVALID_DEPENDENCY",
          event.record.phase,
          `事件 ${event.record.eventId} 提前引用尚未产生结果的 ${depId}`,
          { details: { eventIds: [event.record.eventId, depId] } },
        );
      }
    }
  }
}

function sortingKey(event: ScheduledR1Event): [number, number, string] {
  return [
    eventEffectiveSecond(event.record),
    toGameSeconds(event.record.startHour),
    event.record.eventId,
  ];
}

function normalizeEffectInput(
  raw: R1EffectInput,
  event: R1EventRecord,
): R1EffectInput {
  if (!raw || typeof raw !== "object") {
    throw new TrialError("INVALID_EVENT", event.phase, `事件 ${event.eventId} 的效果无效`);
  }
  if (typeof raw.effectId !== "string" || !raw.effectId.trim()) {
    throw new TrialError("INVALID_EVENT", event.phase, `事件 ${event.eventId} 的效果缺少编号`);
  }
  if (typeof raw.type !== "string" || !raw.type.trim()) {
    throw new TrialError("INVALID_EVENT", event.phase, `效果 ${raw.effectId} 缺少类型`);
  }
  return raw;
}

function collectAllEffects(events: ScheduledR1Event[]): Array<{ event: R1EventRecord; effect: R1EffectInput }> {
  const output: Array<{ event: R1EventRecord; effect: R1EffectInput }> = [];
  for (const event of events) {
    for (const raw of event.inputEffects ?? []) {
      output.push({ event: event.record, effect: normalizeEffectInput(raw, event.record) });
    }
  }
  return output;
}

function validateEffectUniqueness(all: Array<{ event: R1EventRecord; effect: R1EffectInput }>): void {
  const ids = new Set<string>();
  const refKeys = new Set<string>();
  for (const { event, effect } of all) {
    if (ids.has(effect.effectId)) {
      throw new TrialError("DUPLICATE_EFFECT", event.phase, `效果编号重复：${effect.effectId}`, {
        details: { effectIds: [effect.effectId], eventIds: [event.eventId] },
      });
    }
    ids.add(effect.effectId);
    if (effect.refKey) {
      const key = `${effect.type}:${effect.refKey}`;
      if (refKeys.has(key)) {
        throw new TrialError("DUPLICATE_EFFECT", event.phase, `同一效果引用被重复核销：${effect.refKey}`, {
          details: { refKey: effect.refKey, effectIds: [effect.effectId], eventIds: [event.eventId] },
        });
      }
      refKeys.add(key);
    }
  }
}

function lossComponents(effect: R1EffectInput): {
  unitId?: string;
  personnel: number;
  equipment: Record<string, number>;
} {
  const unitId = effect.unitId ?? effect.targetId;
  const personnel = roundHalfEven(
    effect.personnel ?? (effect.resourceType === "personnel" ? effect.amount ?? effect.quantity ?? 0 : 0),
  );
  const equipment: Record<string, number> = {};
  if (effect.equipment) {
    for (const [model, raw] of Object.entries(effect.equipment)) {
      const value = roundHalfEven(raw);
      if (value > 0) equipment[model] = value;
    }
  }
  const resourceType = effect.resourceType;
  if (resourceType?.startsWith("equipment:")) {
    const model = resourceType.slice("equipment:".length);
    const value = roundHalfEven(effect.amount ?? effect.quantity ?? 0);
    if (model && value > 0) equipment[model] = (equipment[model] ?? 0) + value;
  } else if (resourceType === "equipment" && effect.payload?.equipment && typeof effect.payload.equipment === "object") {
    for (const [model, raw] of Object.entries(effect.payload.equipment as Record<string, number>)) {
      const value = roundHalfEven(raw);
      if (value > 0) equipment[model] = (equipment[model] ?? 0) + value;
    }
  }
  return { ...(unitId ? { unitId } : {}), personnel, equipment };
}

function availableForEffect(
  state: CampaignState,
  unitId: string,
  resourceType: string | undefined,
  equipment: Record<string, number>,
  personnel: number,
): number | undefined {
  const unit = state.units[unitId];
  if (!unit) return undefined;
  if (resourceType === "personnel" || (personnel > 0 && Object.keys(equipment).length === 0)) {
    return unit.personnel;
  }
  if (resourceType?.startsWith("equipment:")) {
    return unit.equipment[resourceType.slice("equipment:".length)] ?? 0;
  }
  const models = Object.keys(equipment);
  if (models.length === 1) {
    return unit.equipment[models[0]!] ?? 0;
  }
  return undefined;
}

function validateSameTimeLosses(
  events: ScheduledR1Event[],
  state: CampaignState,
): void {
  const demand = new Map<string, { total: number; available: number; eventIds: string[] }>();
  for (const scheduled of events) {
    for (const raw of scheduled.inputEffects ?? []) {
      const effect = normalizeEffectInput(raw, scheduled.record);
      if (effect.type !== "loss") continue;
      const parts = lossComponents(effect);
      if (!parts.unitId) continue;
      const unit = state.units[parts.unitId];
      if (!unit) {
        throw new TrialError("UNKNOWN_UNIT", scheduled.record.phase, `损失引用未知单位：${parts.unitId}`);
      }
      if (parts.personnel > 0) {
        const key = `${parts.unitId}:personnel`;
        const current = demand.get(key) ?? { total: 0, available: unit.personnel, eventIds: [] };
        current.total += parts.personnel;
        current.eventIds.push(scheduled.record.eventId);
        demand.set(key, current);
      }
      for (const [model, amount] of Object.entries(parts.equipment)) {
        const key = `${parts.unitId}:equipment:${model}`;
        const current = demand.get(key) ?? {
          total: 0,
          available: unit.equipment[model] ?? 0,
          eventIds: [],
        };
        current.total += amount;
        current.eventIds.push(scheduled.record.eventId);
        demand.set(key, current);
      }
    }
  }
  for (const [key, entry] of demand) {
    if (entry.total > entry.available) {
      const [unitId] = key.split(":");
      throw new TrialError("RESOURCE_CONFLICT", "3B", "同一时刻效果超出可用资源", {
        details: { eventIds: [...new Set(entry.eventIds)], unitId },
      });
    }
  }
}

function applyExplicitEffect(
  context: R1ReplayContext,
  effectInput: R1EffectInput,
): R1EffectRecord {
  const event = context.event;
  const baseRecord: R1EffectRecord = {
    effectId: effectInput.effectId,
    eventId: event.eventId,
    ...(event.actionId ? { actionId: event.actionId } : {}),
    phase: event.phase,
    type: effectInput.type,
    status: effectInput.status ?? "applied",
    ...(effectInput.side ? { side: effectInput.side } : {}),
    ...(effectInput.sourceAccount ? { sourceAccount: effectInput.sourceAccount } : {}),
    ...(effectInput.targetId ? { targetId: effectInput.targetId } : {}),
    ...(effectInput.unitId ? { unitId: effectInput.unitId } : {}),
    ...(effectInput.poolId ? { poolId: effectInput.poolId } : {}),
    ...(effectInput.detachmentFrom ? { detachmentFrom: effectInput.detachmentFrom } : {}),
    ...(effectInput.resourceType ? { resourceType: effectInput.resourceType } : {}),
    ...(effectInput.amount !== undefined ? { amount: effectInput.amount } : {}),
    ...(effectInput.quantity !== undefined ? { quantity: effectInput.quantity } : {}),
    ...(effectInput.unit ? { unit: effectInput.unit } : {}),
    ...(effectInput.windowStartHour !== undefined ? { windowStartHour: effectInput.windowStartHour } : {}),
    ...(effectInput.windowEndHour !== undefined ? { windowEndHour: effectInput.windowEndHour } : {}),
    ...(effectInput.refKey ? { refKey: effectInput.refKey } : {}),
    ...(effectInput.reportIds ? { reportIds: [...effectInput.reportIds] } : {}),
    ...(effectInput.payload ? { payload: structuredClone(effectInput.payload) } : {}),
    ...(effectInput.rulingRefs ? { rulingRefs: [...effectInput.rulingRefs] } : {}),
  };
  if (effectInput.type === "loss") {
    const parts = lossComponents(effectInput);
    if (!parts.unitId) {
      throw new TrialError("INVALID_EVENT", event.phase, `损失效果 ${effectInput.effectId} 缺少目标单位`);
    }
    const unit = context.state.units[parts.unitId];
    if (!unit) {
      throw new TrialError("UNKNOWN_UNIT", event.phase, `损失引用未知单位：${parts.unitId}`);
    }
    const available = availableForEffect(
      context.state,
      parts.unitId,
      effectInput.resourceType,
      parts.equipment,
      parts.personnel,
    );
    if (effectInput.assumedAvailable !== undefined && available !== undefined && available !== effectInput.assumedAvailable) {
      throw new TrialError(
        "STALE_DEPENDENCY",
        event.phase,
        `事件 ${event.eventId} 依赖的余额已变化`,
        {
          details: {
            eventIds: [event.eventId],
            unitId: parts.unitId,
            expected: effectInput.assumedAvailable,
            actual: available,
          },
        },
      );
    }
    if (available !== undefined) {
      const requested = parts.personnel + Object.values(parts.equipment).reduce((a, b) => a + b, 0);
      if (requested > available && parts.personnel > 0 && Object.keys(parts.equipment).length > 0) {
        // 多资源池必须在各自池内校验，交给账本。
      } else if (requested > available && effectInput.resourceType !== undefined) {
        throw new TrialError("INVALID_LOSS", event.phase, `损失超过可用余额：${parts.unitId}`, {
          details: { eventIds: [event.eventId], unitId: parts.unitId },
        });
      }
    }
    try {
      const applied = applyFormationLoss(context.state, {
        id: `r1:${effectInput.effectId}`,
        unitId: parts.unitId,
        personnel: parts.personnel,
        equipment: parts.equipment,
        hour: event.effectiveHour,
        source: event.phase,
      });
      context.state = applied.state;
    } catch (error) {
      if (error instanceof Error && error.name === "DeploymentError") {
        throw new TrialError("INVALID_LOSS", event.phase, `损失核销失败：${parts.unitId}`);
      }
      throw error;
    }
    return {
      ...baseRecord,
      unitId: parts.unitId,
      amount:
        effectInput.amount ??
        effectInput.quantity ??
        parts.personnel +
          Object.values(parts.equipment).reduce((a, b) => a + b, 0),
      ...(parts.personnel > 0 ? { payload: { ...(baseRecord.payload ?? {}), personnel: parts.personnel } } : {}),
      ...(Object.keys(parts.equipment).length > 0
        ? { payload: { ...(baseRecord.payload ?? {}), ...(parts.personnel > 0 ? { personnel: parts.personnel } : {}), equipment: parts.equipment } }
        : {}),
    };
  }
  if (effectInput.type === "move") {
    const unitId = effectInput.unitId ?? effectInput.targetId;
    const location = effectInput.location ?? (effectInput.payload?.location as { lon: number; lat: number } | undefined);
    if (!unitId || !location) {
      throw new TrialError("INVALID_EVENT", event.phase, `移动效果 ${effectInput.effectId} 缺少单位或位置`);
    }
    const unit = context.state.units[unitId];
    if (!unit) throw new TrialError("UNKNOWN_UNIT", event.phase, `移动引用未知单位：${unitId}`);
    const gate = actionGateForUnit(context.state, unitId, event.effectiveHour);
    assertReforgerActionGate(context.state, gate, unitId, event.effectiveHour, "summary", "move");
    if (
      !Number.isFinite(location.lon) ||
      !Number.isFinite(location.lat) ||
      location.lon < -180 ||
      location.lon > 180 ||
      location.lat < -90 ||
      location.lat > 90
    ) {
      throw new TrialError("INVALID_EVENT", event.phase, "移动终点坐标无效");
    }
    const expected = effectInput.expectedLocation;
    if (
      expected &&
      (Math.abs(expected.lon - unit.location.lon) > 1e-9 || Math.abs(expected.lat - unit.location.lat) > 1e-9)
    ) {
      throw new TrialError("STALE_DEPENDENCY", event.phase, `事件 ${event.eventId} 起点已变化`, {
        details: { eventIds: [event.eventId], unitId },
      });
    }
    unit.location = { lon: location.lon, lat: location.lat };
    const deployment = context.state.deployments?.entities.find(
      (entity) => entity.id === unitId || entity.formationNodeId === unit.formationNodeId,
    );
    if (deployment) deployment.location = { lon: location.lon, lat: location.lat };
    return { ...baseRecord, unitId };
  }
  return baseRecord;
}

function updateReceiptFromEvent(context: R1ReplayContext): void {
  const actionId = context.event.actionId;
  if (!actionId) return;
  const receipt = context.receipts.get(actionId);
  if (!receipt) return;
  if (!receipt.eventIds.includes(context.event.eventId)) {
    receipt.eventIds.push(context.event.eventId);
  }
  const requested = context.event.status ?? (context.event.payload?.receiptStatus as string | undefined);
  if (requested === "partial" || requested === "in-progress" || requested === "not-executed") {
    receipt.status = requested;
    if (requested === "not-executed" || requested === "partial" || requested === "in-progress") {
      const reason = context.event.payload?.reason;
      if (typeof reason === "string" && reason.trim()) receipt.reason = reason.slice(0, 240);
    }
  } else if (receipt.status === "not-executed" && requested !== "not-executed") {
    receipt.status = "executed";
  } else if (receipt.status === "in-progress" && (requested === undefined || requested === "executed")) {
    receipt.status = "executed";
  }
}

export interface R1ReplayResult {
  state: CampaignState;
  events: R1EventRecord[];
  effects: R1EffectRecord[];
  receipts: Map<string, R1OrderReceipt>;
}

export function runR1Replay(
  initialState: CampaignState,
  openingHour: number,
  window: TimeWindow,
  scheduled: ScheduledR1Event[],
  options: {
    receipts?: Map<string, R1OrderReceipt>;
    rulings?: R1RulingRecord[];
    resolveDice?: R1ReplayContext["resolveDice"];
    beforeEvent?: (context: R1ReplayContext) => void;
  } = {},
): R1ReplayResult {
  validateEventGraph(scheduled);
  const allEffects = collectAllEffects(scheduled);
  validateEffectUniqueness(allEffects);

  const events = new Map<string, R1EventRecord>();
  for (const item of scheduled) {
    events.set(item.record.eventId, { ...structuredClone(item.record), effects: [] });
  }
  const receipts = options.receipts ?? new Map<string, R1OrderReceipt>();
  const contextBase: R1ReplayContext = {
    state: structuredClone(initialState),
    openingHour,
    window,
    receipts,
    effects: [],
    events,
    rulings: options.rulings ?? [],
    event: scheduled[0]?.record ?? ({} as R1EventRecord),
    ...(options.resolveDice ? { resolveDice: options.resolveDice } : {}),
  };

  const ordered = [...scheduled].sort((left, right) => {
    const a = sortingKey(left);
    const b = sortingKey(right);
    if (a[0] !== b[0]) return a[0] - b[0];
    if (a[1] !== b[1]) return a[1] - b[1];
    return a[2].localeCompare(b[2]);
  });

  let index = 0;
  while (index < ordered.length) {
    const group: ScheduledR1Event[] = [];
    const firstEffective = eventEffectiveSecond(ordered[index]!.record);
    while (index < ordered.length && eventEffectiveSecond(ordered[index]!.record) === firstEffective) {
      group.push(ordered[index]!);
      index += 1;
    }
    validateSameTimeLosses(group, contextBase.state);
    for (const scheduledEvent of group) {
      const record = events.get(scheduledEvent.record.eventId)!;
      const context: R1ReplayContext = { ...contextBase, event: record };
      options.beforeEvent?.(context);
      contextBase.state = context.state;
      const beforeLength = context.effects.length;
      if (scheduledEvent.apply) {
        scheduledEvent.apply(context);
      } else {
        for (const raw of scheduledEvent.inputEffects ?? []) {
          const effect = normalizeEffectInput(raw, record);
          const applied = applyExplicitEffect(context, effect);
          context.effects.push(applied);
        }
      }
      contextBase.state = context.state;
      record.effects = context.effects.slice(beforeLength).map((item) => structuredClone(item));
      updateReceiptFromEvent({ ...context, event: record });
      // 回执更新后的 map 引用保持一致。
      for (const [key, value] of receipts) contextBase.receipts.set(key, value);
    }
  }

  for (const receipt of receipts.values()) {
    for (const effect of contextBase.effects) {
      if (effect.actionId === receipt.actionId && !(receipt.effectIds ?? []).includes(effect.effectId)) {
        receipt.effectIds = [...(receipt.effectIds ?? []), effect.effectId];
      }
    }
  }

  return {
    state: contextBase.state,
    events: ordered.map((item) => events.get(item.record.eventId)!),
    effects: contextBase.effects,
    receipts,
  };
}
