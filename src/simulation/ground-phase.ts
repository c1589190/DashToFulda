import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint } from "../model/types.js";
import { groundContactCandidates } from './ground-contacts.js';
import { assessEngagementIntelligence } from "../intelligence/assessment.js";
import { validGeoPoint, applyLoss } from "./ground-loss.js";
import { IntelligenceError, type EngagementIntelligenceOutcome } from "../intelligence/types.js";
import { applyReport } from "../intelligence/operations.js";
import {
  assertDecisionTime, assertReconOccupancy, isOngoing, toTrialIntelError,
  type GroundPhaseConstraints,
} from "./phase-constraints.js";
import { TrialError } from "./errors.js";
import type {
  EngagementInput,
  FrozenAirShare,
  GroundInput,
  GroundPhaseOutcome,
  LossInput,
  MovementInput,
  RefereeInput,
  TimeWindow,
} from "./types.js";
import { resolveR1Rules } from "./r1-rules.js";
import { R1_RULES_DEFAULTS } from "./r1-rules.js";
import { toGameSeconds, validateTimeInterval } from "./r1-time.js";
import {
  isLegacyMovement,
  runMovementPlan,
  type GroundMovementRecord,
  type MovementTrajectory,
} from "./r1-movement.js";
import { computeContactEvents } from "./r1-contacts.js";
import { runR1Engagements } from "./r1-engagement.js";
import type { R1MovementExtension, R1OngoingTask, R1OrderReceipt } from "./r1-types.js";

export function assertWithinWindow(
  startHour: unknown,
  endHour: unknown,
  window: TimeWindow,
  phase: "3B" | "3C",
): void {
  if (
    typeof startHour !== "number" ||
    typeof endHour !== "number" ||
    !Number.isFinite(startHour) ||
    !Number.isFinite(endHour) ||
    startHour > endHour
  ) {
    throw new TrialError("INVALID_TIME_WINDOW", phase, "事件时间区间无效");
  }
  if (startHour < window.startHour || endHour > window.endHour) {
    throw new TrialError("OUTSIDE_TIME_WINDOW", phase, "事件超出本轮四小时时间窗");
  }
}

function consumeShare(shareId: string, shareIndex: Map<string, FrozenAirShare>, phase: "3B"): void {
  const share = shareIndex.get(shareId);
  if (!share) {
    throw new TrialError("UNKNOWN_SHARE", phase, `未知空中份额：${shareId}`, { shareId });
  }
  if (share.consumed) {
    throw new TrialError(
      "DUPLICATE_ALLOCATION",
      phase,
      `空中份额 ${shareId} 已在 ${share.consumedPhase ?? phase} 核销`,
      { shareId, conflictPhase: share.consumedPhase ?? phase },
    );
  }
  if (share.mission !== "close-support") {
    throw new TrialError("SHARE_MISSION_MISMATCH", phase, `空中份额 ${shareId} 任务类型不适用于 3B 近距支援`, {
      shareId,
    });
  }
  share.consumed = true;
  share.consumedPhase = phase;
}

export function runGroundPhase(
  candidate: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  shareIndex: Map<string, FrozenAirShare>,
  constraints: GroundPhaseConstraints = {},
): GroundPhaseOutcome {
  const ground = (referee as Partial<RefereeInput>).ground as Partial<GroundInput> | undefined;
  if (
    !ground ||
    typeof ground !== "object" ||
    !Array.isArray(ground.movements) ||
    !Array.isArray(ground.engagements)
  ) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3B", "3B 缺少地面裁判输入");
  }

  const movementsOut: GroundPhaseOutcome["movements"] = [];
  const movedUnits = new Set<string>();
  for (const raw of ground.movements) {
    const movement = raw as Partial<MovementInput>;
    assertWithinWindow(movement.startHour, movement.endHour, window, "3B");
    if (!movement.unitId || !candidate.units[movement.unitId]) {
      throw new TrialError("UNKNOWN_UNIT", "3B", "机动引用未知单位");
    }
    assertDecisionTime(
      movement.startHour as number,
      isOngoing(movement as { alreadyInProgress?: boolean; ongoing?: boolean }),
      constraints,
      "3B",
    );
    assertReconOccupancy(
      candidate,
      [movement.unitId],
      movement.startHour as number,
      movement.endHour as number,
      constraints,
    );
    if (movedUnits.has(movement.unitId)) {
      throw new TrialError("DUPLICATE_MOVEMENT", "3B", "同一单位在本轮重复机动");
    }
    if (!validGeoPoint(movement.to)) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3B", "机动终点坐标无效");
    }
    const unit = candidate.units[movement.unitId];
    if (!unit) continue;
    const from = { ...unit.location };
    const to = { lon: movement.to.lon, lat: movement.to.lat };
    unit.location = to;
    const deployment = candidate.deployments?.entities.find(
      (entity) => entity.id === unit.id || entity.formationNodeId === unit.formationNodeId,
    );
    if (deployment) deployment.location = { ...to };
    movedUnits.add(unit.id);
    movementsOut.push({
      unitId: unit.id,
      from,
      to,
      startHour: movement.startHour as number,
      endHour: movement.endHour as number,
    });
  }

  const engagementIds = new Set<string>();
  const engagementsOut: GroundPhaseOutcome["engagements"] = [];
  const consumedShareIds: string[] = [];
  const losses = new Map<string, { personnel: number; equipment: Record<string, number> }>();

  const busyUntil = new Map<string, number>();
  for (const raw of [...ground.engagements].sort((a, b) => a.startHour - b.startHour)) {
    const engagement = raw as Partial<EngagementInput>;
    if (!engagement.id || engagementIds.has(engagement.id)) {
      throw new TrialError("DUPLICATE_ENGAGEMENT", "3B", "交战编号重复或缺失");
    }
    engagementIds.add(engagement.id);
    if (engagement.theater !== "fulda" && engagement.theater !== "northag" && engagement.theater !== "south") {
      throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战战区无效");
    }
    assertWithinWindow(engagement.startHour, engagement.endHour, window, "3B");
    if (
      !engagement.attackerUnit ||
      !engagement.defenderUnit ||
      !candidate.units[engagement.attackerUnit] ||
      !candidate.units[engagement.defenderUnit]
    ) {
      throw new TrialError("UNKNOWN_UNIT", "3B", "交战引用未知单位");
    }
    assertDecisionTime(
      engagement.startHour as number,
      isOngoing(engagement as { alreadyInProgress?: boolean; ongoing?: boolean }),
      constraints,
      "3B",
    );
    assertReconOccupancy(
      candidate,
      [engagement.attackerUnit, engagement.defenderUnit],
      engagement.startHour as number,
      engagement.endHour as number,
      constraints,
    );
    const attacker = candidate.units[engagement.attackerUnit]!;
    const defender = candidate.units[engagement.defenderUnit]!;
    if (attacker.side === defender.side || engagement.startHour === engagement.endHour) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战须由对立双方在有效时间段内进行");
    }
    const site = engagement.site;
    if (
      site !== undefined &&
      (!validGeoPoint(site) || typeof site.name !== "string" || !site.name.trim() || site.name.length > 64)
    ) {
      throw new TrialError("INVALID_REFEREE_INPUT", "3B", "交战地点无效");
    }
    const combatants = [attacker, defender].map((unit) => {
      if ((busyUntil.get(unit.id) ?? -Infinity) > engagement.startHour! || unit.personnel <= 0) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "参战单位时段重叠或已无人员");
      }
      busyUntil.set(unit.id, engagement.endHour!);
      return {
        unitId: unit.id,
        side: unit.side,
        before: { personnel: unit.personnel, equipment: { ...unit.equipment } },
      };
    });
    const shareIds = Array.isArray(engagement.shareIds) ? engagement.shareIds : [];
    for (const shareId of shareIds) {
      consumeShare(shareId, shareIndex, "3B");
      if (shareIndex.get(shareId)?.theater !== engagement.theater)
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "近援份额与战斗战区不符", { shareId });
      consumedShareIds.push(shareId);
    }
    let intelligenceOutcome: EngagementIntelligenceOutcome | undefined;
    if (engagement.intelligence) {
      try {
        intelligenceOutcome = assessEngagementIntelligence(candidate, {
          id: engagement.id,
          startHour: engagement.startHour as number,
          attackerUnit: engagement.attackerUnit,
          defenderUnit: engagement.defenderUnit,
          intelligence: engagement.intelligence,
        });
      } catch (error) {
        if (error instanceof IntelligenceError) throw toTrialIntelError(error);
        throw error;
      }
    }
    const lossPrefix = `${candidate.campaignId}:H${window.startHour}:${engagement.id}`;
    const attackerDelta = applyLoss(
      engagement.attackerUnit,
      engagement.attackerLoss,
      candidate,
      `${lossPrefix}:${engagement.attackerUnit}:attacker`,
      engagement.endHour as number,
    );
    const defenderDelta = applyLoss(
      engagement.defenderUnit,
      engagement.defenderLoss,
      candidate,
      `${lossPrefix}:${engagement.defenderUnit}:defender`,
      engagement.endHour as number,
    );
    for (const [unitId, delta] of [
      [engagement.attackerUnit, attackerDelta] as const,
      [engagement.defenderUnit, defenderDelta] as const,
    ]) {
      if (delta.personnel === 0 && Object.keys(delta.equipment).length === 0) {
        continue;
      }
      const existing = losses.get(unitId) ?? { personnel: 0, equipment: {} };
      existing.personnel += delta.personnel;
      for (const [model, count] of Object.entries(delta.equipment)) {
        existing.equipment[model] = (existing.equipment[model] ?? 0) + count;
      }
      losses.set(unitId, existing);
    }
    engagementsOut.push({
      ...(site ? { site: { name: site.name, lat: site.lat, lon: site.lon } } : {}),
      combatants: combatants.map((unit, i) => ({ ...unit, loss: i === 0 ? attackerDelta : defenderDelta })),
      id: engagement.id,
      theater: engagement.theater,
      attackerUnit: engagement.attackerUnit,
      defenderUnit: engagement.defenderUnit,
      shareIds: [...shareIds],
      startHour: engagement.startHour as number,
      endHour: engagement.endHour as number,
      ...(intelligenceOutcome ? { intelligence: intelligenceOutcome } : {}),
    });
  }

  const reportsApplied: string[] = [];
  for (const draft of ground.observations ?? []) {
    const source = draft.source ?? { type: "natural", phase: "3B" };
    try {
      const report = applyReport(candidate, draft, source);
      reportsApplied.push(report.id);
    } catch (error) {
      if (error instanceof IntelligenceError) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "3B 自然观察报告无效");
      }
      throw error;
    }
  }

  return {
    window: { ...window },
    contactCandidates: groundContactCandidates(candidate, window.endHour, ground.closingCorridors),
    movements: movementsOut,
    engagements: engagementsOut,
    consumedShareIds,
    losses: [...losses.entries()].map(([unitId, loss]) => ({
      unitId,
      personnel: loss.personnel,
      equipment: { ...loss.equipment },
    })),
    ...(reportsApplied.length > 0 ? { reportsApplied } : {}),
  };
}


export interface R1GroundPhaseOptions {
  openingState?: CampaignState;
  resolveDice?: (eventId: string, purpose: string, input?: import("./r1-types.js").DicePairInput) => import("./r1-types.js").R1DiceRecord;
  receipts?: Map<string, R1OrderReceipt>;
  beforeAction?: (state: CampaignState, hour: number, kind: "movement" | "engagement") => void;
  beforeEngagement?: (state: CampaignState, engagement: EngagementInput) => void;
  strategicSpeedFactorBySide?: Partial<Record<"red" | "blue", number>>;
}

export function runR1GroundPhase(
  candidate: CampaignState,
  referee: RefereeInput,
  window: TimeWindow,
  shareIndex: Map<string, FrozenAirShare>,
  constraints: GroundPhaseConstraints = {},
  options: R1GroundPhaseOptions = {},
): GroundPhaseOutcome {
  const rules = referee.rulesVersion ? resolveR1Rules(referee).rules : R1_RULES_DEFAULTS;
  const ground = (referee as Partial<RefereeInput>).ground as Partial<GroundInput> | undefined;
  if (
    !ground ||
    typeof ground !== "object" ||
    !Array.isArray(ground.movements) ||
    !Array.isArray(ground.engagements)
  ) {
    throw new TrialError("INVALID_REFEREE_INPUT", "3B", "3B 缺少地面裁判输入");
  }
  if (!candidate.r1) candidate.r1 = { schemaVersion: 1 };
  const openingTasks = structuredClone(candidate.r1.ongoingTasks ?? []);
  const openingTaskById = new Map(openingTasks.map((task) => [task.taskId, task]));
  const referencedTaskIds = new Set(
    ground.movements
      .map((movement) => (movement as MovementInput & R1MovementExtension).taskId)
      .filter((value): value is string => typeof value === "string"),
  );
  const nextOngoing: R1OngoingTask[] = [];
  const movementsOut: GroundPhaseOutcome["movements"] = [];
  const trajectories: MovementTrajectory[] = [];
  const corridorMap: Record<string, string> = { ...(ground.closingCorridors ?? {}) };
  const movedLegacy = new Set<string>();
  const rawMovements = ground.movements.map((item) => item as MovementInput & R1MovementExtension);
  const sorted = [...rawMovements].sort(
    (a, b) => a.startHour - b.startHour || a.unitId.localeCompare(b.unitId),
  );
  for (const movement of sorted) {
    if (!movement.unitId || !candidate.units[movement.unitId]) {
      throw new TrialError("UNKNOWN_UNIT", "3B", "机动引用未知单位");
    }
    validateTimeInterval(movement.startHour, movement.endHour, window, "3B");
    options.beforeAction?.(candidate, movement.startHour, "movement");
    const unit = candidate.units[movement.unitId]!;
    assertDecisionTime(
      movement.startHour,
      isOngoing(movement),
      constraints,
      "3B",
    );
    assertReconOccupancy(
      candidate,
      [movement.unitId],
      movement.startHour,
      movement.endHour,
      constraints,
    );
    const matchingTask = movement.taskId ? openingTaskById.get(movement.taskId) : undefined;
    if (matchingTask) {
      referencedTaskIds.add(matchingTask.taskId);
      const start = Math.max(
        movement.startHour,
        matchingTask.settledThroughHour,
        window.startHour,
      );
      if (start >= window.endHour) {
        nextOngoing.push(matchingTask);
        continue;
      }
      const continuationPayload = matchingTask.payload?.continuation as
        | { steps?: unknown[] }
        | undefined;
      if (
        !continuationPayload?.steps ||
        (movement.route === undefined &&
          movement.points === undefined &&
          movement.steps === undefined)
      ) {
        if (
          movement.route === undefined &&
          movement.points === undefined &&
          movement.steps === undefined &&
          movement.baseSpeedKmPerHour === undefined &&
          movement.terrain === undefined &&
          movement.construction === undefined &&
          movement.river === undefined
        ) {
          const from = { ...unit.location };
          const to = { lon: movement.to.lon, lat: movement.to.lat };
          unit.location = to;
          const deployment = candidate.deployments?.entities.find(
            (entity) => entity.id === unit.id || entity.formationNodeId === unit.formationNodeId,
          );
          if (deployment) deployment.location = { ...to };
          movementsOut.push({
            unitId: unit.id,
            from,
            to,
            startHour: movement.startHour,
            endHour: Math.min(window.endHour, movement.endHour),
            status: "completed",
            taskId: matchingTask.taskId,
            actualPosition: { ...to },
          });
          continue;
        }
      }
      const continuationInput: MovementInput & R1MovementExtension = {
        ...movement,
        startHour: start,
        endHour: window.endHour,
        ongoing: true,
        taskId: matchingTask.taskId,
      };
      const result = runMovementPlan(continuationInput, movement.unitId, unit.side, {
        state: candidate,
        window,
        rules,
        openingTask: matchingTask,
        strategicSpeedFactor: options.strategicSpeedFactorBySide?.[unit.side] ?? 1,
      });
      movementsOut.push(result.movement);
      if (result.trajectory) trajectories.push(result.trajectory);
      if (result.corridor) corridorMap[movement.unitId] = result.corridor;
      if (result.ongoing) nextOngoing.push(result.ongoing);
      continue;
    }
    if (isLegacyMovement(movement)) {
      if (movedLegacy.has(movement.unitId)) {
        throw new TrialError("DUPLICATE_MOVEMENT", "3B", "同一单位在本轮重复机动");
      }
      if (!validGeoPoint(movement.to)) {
        throw new TrialError("INVALID_REFEREE_INPUT", "3B", "机动终点坐标无效");
      }
      const from = { ...unit.location };
      const to = { lon: movement.to.lon, lat: movement.to.lat };
      unit.location = to;
      const deployment = candidate.deployments?.entities.find(
        (entity) => entity.id === unit.id || entity.formationNodeId === unit.formationNodeId,
      );
      if (deployment) deployment.location = { ...to };
      movedLegacy.add(unit.id);
      movementsOut.push({
        unitId: unit.id,
        from,
        to,
        startHour: movement.startHour,
        endHour: movement.endHour,
        status: "completed",
        actualPosition: { ...to },
      });
      continue;
    }
    const result = runMovementPlan(movement, movement.unitId, unit.side, {
      state: candidate,
      window,
      rules,
      strategicSpeedFactor: options.strategicSpeedFactorBySide?.[unit.side] ?? 1,
    });
    movementsOut.push(result.movement);
    if (result.trajectory) trajectories.push(result.trajectory);
    if (result.corridor) corridorMap[movement.unitId] = result.corridor;
    if (result.ongoing) nextOngoing.push(result.ongoing);
    if (result.movement.endHour < movement.endHour && result.movement.status === "in-progress") {
      // 已有在途任务保留到下轮，不在本轮重复结算。
    }
  }

  // 自动续办未被本轮输入显式引用的期初持续任务。
  for (const task of openingTasks.sort(
    (a, b) =>
      (a.settledThroughHour ?? window.startHour) - (b.settledThroughHour ?? window.startHour) ||
      a.taskId.localeCompare(b.taskId),
  )) {
    if (referencedTaskIds.has(task.taskId)) continue;
    if (!["movement", "construction", "bridge", "deployment"].includes(task.kind)) {
      nextOngoing.push(task);
      continue;
    }
    const unitId = task.unitId ?? task.unitIds?.[0];
    if (!unitId || !candidate.units[unitId]) {
      nextOngoing.push(task);
      continue;
    }
    const start = Math.max(task.settledThroughHour ?? window.startHour, window.startHour);
    if (start >= window.endHour) {
      nextOngoing.push(task);
      continue;
    }
    const unit = candidate.units[unitId]!;
    const pseudo: MovementInput & R1MovementExtension = {
      unitId,
      to: task.endpoint ?? task.actualPosition ?? unit.location,
      startHour: start,
      endHour: window.endHour,
      ongoing: true,
      taskId: task.taskId,
    };
    const result = runMovementPlan(pseudo, unitId, unit.side, {
      state: candidate,
      window,
      rules,
      openingTask: task,
      strategicSpeedFactor: options.strategicSpeedFactorBySide?.[unit.side] ?? 1,
    });
    movementsOut.push(result.movement);
    if (result.trajectory) trajectories.push(result.trajectory);
    if (result.ongoing) nextOngoing.push(result.ongoing);
  }

  candidate.r1 = {
    ...(candidate.r1 ?? { schemaVersion: 1 }),
    schemaVersion: 1,
    ongoingTasks: nextOngoing,
  };

  const engagementResult = runR1Engagements(
    candidate,
    referee,
    window,
    shareIndex,
    constraints,
    rules,
    {
      ...(options.resolveDice ? { resolveDice: options.resolveDice } : {}),
      ...(options.receipts ? { receipts: options.receipts } : {}),
      ...(options.beforeEngagement ? { beforeEngagement: options.beforeEngagement } : {}),
    },
  );

  // 旧路径仅负责 3B 自然/接敌观察报告，避免重复处理交战。
  const observationReferee = structuredClone(referee);
  observationReferee.ground = {
    ...(referee.ground ?? { movements: [], engagements: [] }),
    movements: [],
    engagements: [],
    ...(referee.ground?.observations ? { observations: referee.ground.observations } : {}),
  };
  const observationOutcome = runGroundPhase(
    candidate,
    observationReferee,
    window,
    shareIndex,
    constraints,
  );

  const contactThreshold = rules.ground?.contactKm ?? 30;
  const contactEvents = computeContactEvents(trajectories, window, contactThreshold);
  const contactCandidates = groundContactCandidates(candidate, window.endHour, corridorMap);
  const reportsApplied = [
    ...engagementResult.reportsApplied,
    ...(observationOutcome.reportsApplied ?? []),
  ];

  return {
    window: { ...window },
    contactCandidates,
    contactEvents,
    movements: movementsOut,
    engagements: engagementResult.engagements,
    consumedShareIds: engagementResult.consumedShareIds,
    losses: engagementResult.losses,
    ...(reportsApplied.length > 0 ? { reportsApplied } : {}),
  };
}
