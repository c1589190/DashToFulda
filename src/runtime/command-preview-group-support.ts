import type { CampaignState } from "../model/campaign.js";
import type { GeoPoint, SeatId, Side } from "../model/types.js";
import { freezeOrders } from "../orders/freeze.js";
import type { OrderCandidate, FrozenOrders } from "../orders/types.js";
import { runTrial } from "../simulation/trial.js";
import { digestOf } from "../storage/digest.js";
import { haversineKm } from "../intelligence/contact.js";
import type { RoundWorkFile } from "./work-types.js";
import type { IntakeStage } from "./types.js";
import type { RefereeInput } from "../simulation/types.js";
import type {
  CommandPreviewExcluded,
  CommandPreviewGroupResult,
  CommandPreviewMember,
  CommandPreviewUnitPosition,
} from "./command-intent-types.js";
import type { GroupPreviewScope, MemberRef, SelectedMember } from "./command-preview-group-selection.js";
import { parseGeoPoint } from "./command-preview-movement.js";

export function baseGroupResult(input: {
  campaignId: string;
  round: RoundWorkFile;
  stage: IntakeStage;
  scope: GroupPreviewScope;
  state: CampaignState;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest: string;
  perspective: string;
  selectionDigest: string;
  members: CommandPreviewMember[];
  excluded: CommandPreviewExcluded[];
  refereeInput?: RefereeInput;
}): CommandPreviewGroupResult {
  const previewId = digestOf({
    campaignId: input.campaignId,
    openingHour: input.round.openingHour,
    stage: input.stage,
    scope: input.scope,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
    selectionDigest: input.selectionDigest,
  });
  return {
    previewId,
    mode: "unpublished_preview",
    label: "未发布预演",
    previewOnly: true,
    published: false,
    level: "joint",
    scope: input.scope.kind,
    ...(input.scope.seat ? { seat: input.scope.seat } : {}),
    ...(input.scope.side ? { side: input.scope.side } : {}),
    stage: input.stage,
    openingHour: input.round.openingHour,
    officialHour: input.state.hour,
    targetHour: input.round.targetHour,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
    selectionDigest: input.selectionDigest,
    status: "ready",
    members: structuredClone(input.members),
    excluded: structuredClone(input.excluded),
    unitPositions: [],
    airTasks: [],
    contactAreas: [],
    warnings: [],
    errors: [],
    conflicts: [],
    missing: [],
    openQuestions: [],
    diff: {
      unitPositionChanges: [],
      airTasks: [],
      contactAreas: [],
      warnings: [],
      errors: [],
      changed: false,
      counts: {
        unitPositions: 0,
        unitMoves: 0,
        airTasks: 0,
        contactAreas: 0,
        warnings: 0,
        errors: 0,
      },
    },
    summary: "",
    counts: {
      units: 0,
      unitMoves: 0,
      airTasks: 0,
      contactAreas: 0,
      warnings: 0,
      errors: 0,
      conflicts: 0,
      members: input.members.length,
      excluded: input.excluded.length,
      openQuestions: 0,
      officialStateChanged: 0,
    },
  };
}

export function finalizeGroup(result: CommandPreviewGroupResult): CommandPreviewGroupResult {
  const blocking = result.warnings.some((item) => item.blocking);
  if (result.errors.length > 0) result.status = "invalid";
  else if (result.openQuestions.length > 0) result.status = "needs_clarification";
  else if (blocking || result.missing.length > 0 || result.conflicts.length > 0) {
    result.status = "pending_ruling";
  } else {
    result.status = "ready";
  }
  const sortedConflicts = [...result.conflicts].sort(
    (a, b) =>
      a.code.localeCompare(b.code) ||
      (a.unitId ?? "").localeCompare(b.unitId ?? "") ||
      (a.shareId ?? "").localeCompare(b.shareId ?? "") ||
      a.intentIds.join("|").localeCompare(b.intentIds.join("|")),
  );
  result.conflicts = sortedConflicts;
  result.missing = [...new Set(result.missing)];
  result.diff = {
    unitPositionChanges: structuredClone(result.unitPositions),
    airTasks: structuredClone(result.airTasks),
    contactAreas: structuredClone(result.contactAreas),
    warnings: structuredClone(result.warnings),
    errors: structuredClone(result.errors),
    changed:
      result.unitPositions.some((item) => item.moved) ||
      result.airTasks.length > 0 ||
      result.contactAreas.length > 0 ||
      result.conflicts.length > 0,
    counts: {
      unitPositions: result.unitPositions.length,
      unitMoves: result.unitPositions.filter((item) => item.moved).length,
      airTasks: result.airTasks.length,
      contactAreas: result.contactAreas.length,
      warnings: result.warnings.length,
      errors: result.errors.length,
    },
  };
  result.counts = {
    units: result.unitPositions.length,
    unitMoves: result.unitPositions.filter((item) => item.moved).length,
    airTasks: result.airTasks.length,
    contactAreas: result.contactAreas.length,
    warnings: result.warnings.length,
    errors: result.errors.length,
    conflicts: result.conflicts.length,
    members: result.members.length,
    excluded: result.excluded.length,
    openQuestions: result.openQuestions.length,
    officialStateChanged: 0,
  };
  result.summary = `未发布联合预演 ${result.status}：成员 ${result.members.length}（排除 ${result.excluded.length}），单位 ${result.counts.units}（移动 ${result.counts.unitMoves}），航空任务 ${result.counts.airTasks}，接触区域 ${result.counts.contactAreas}，冲突 ${result.counts.conflicts}，警告 ${result.counts.warnings}，错误 ${result.counts.errors}`;
  return result;
}

export function buildVirtualFrozen(
  round: RoundWorkFile,
  members: SelectedMember[],
  state: CampaignState,
): FrozenOrders {
  // 仅在隔离副本上验证整组候选。预演确认不会进入收单、签署或工作存档。
  const candidates = members.map(item => structuredClone(item.candidate) as unknown as OrderCandidate);
  return freezeOrders({
    campaignId: round.campaignId,
    turn: round.openingHour,
    state,
    tree: state.formations,
    assignments: state.commandAssignments,
    airbases: state.airbases,
    reconDigest: round.reconPublication?.digest,
    candidates,
    confirmations: candidates.map(candidate => ({
      candidateId: candidate.id,
      confirmedBy: { id: "preview", role: "dm", seat: candidate.seat },
      decision: "confirm",
    })),
  });
}

export function checkAdjudicationInput(
  result: CommandPreviewGroupResult,
  round: RoundWorkFile,
  refereeInput: RefereeInput | undefined,
): void {
  const missing: string[] = [];
  if (!refereeInput || typeof refereeInput !== "object") {
    missing.push(
      "refereeInput",
      "air.adjudication",
      "ground.movements",
      "ground.engagements",
      "strikes",
    );
  } else {
    if (refereeInput.turn !== round.openingHour || refereeInput.targetTurn !== round.targetHour) {
      missing.push("refereeInput.turn");
    }
    const air = refereeInput.air as {
      adjudication?: unknown;
      shares?: unknown;
      cards?: unknown;
      noFormalAirAction?: unknown;
    } | undefined;
    if (
      !air ||
      (!air.adjudication &&
        !Array.isArray(air.shares) &&
        !Array.isArray(air.cards) &&
        air.noFormalAirAction !== true)
    ) {
      missing.push("air.adjudication");
    }
    if (!refereeInput.ground || !Array.isArray(refereeInput.ground.movements)) {
      missing.push("ground.movements");
    }
    if (!refereeInput.ground || !Array.isArray(refereeInput.ground.engagements)) {
      missing.push("ground.engagements");
    }
    if (!Array.isArray(refereeInput.strikes)) missing.push("strikes");
  }
  if (missing.length > 0) {
    result.missing.push(...missing);
    result.warnings.push({
      code: "ADJUDICATION_INPUT_MISSING",
      message: "缺少完整裁判输入，联合预演只报告缺项，不模拟主推批准",
      blocking: true,
    });
  }
}

export function routeKm(route: GeoPoint[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i += 1) {
    total += haversineKm(route[i - 1]!, route[i]!);
  }
  return total;
}


export function overlayTrialOutcome(
  result: CommandPreviewGroupResult,
  trialResult: ReturnType<typeof runTrial>,
): void {
  const movements: Array<Record<string, unknown>> = [];
  for (const phase of trialResult.phases ?? []) {
    const outcome = phase.outcome as unknown as { movements?: unknown };
    if (Array.isArray(outcome?.movements)) {
      for (const movement of outcome.movements) {
        if (movement && typeof movement === "object") {
          movements.push(movement as Record<string, unknown>);
        }
      }
    }
  }
  if (movements.length === 0) return;
  const latestByUnit = new Map<string, Record<string, unknown>>();
  for (const movement of movements) {
    if (typeof movement.unitId === "string") latestByUnit.set(movement.unitId, movement);
  }
  for (const position of result.unitPositions) {
    const movement = latestByUnit.get(position.unitId);
    if (!movement) continue;
    const from =
      movement.from && typeof movement.from === "object"
        ? (movement.from as GeoPoint)
        : position.before;
    const to =
      (movement.actualPosition as GeoPoint | undefined) ??
      (movement.to as GeoPoint | undefined) ??
      position.after;
    const routeRaw = Array.isArray(movement.actualRoute)
      ? (movement.actualRoute as unknown[])
          .map(parseGeoPoint)
          .filter((item): item is GeoPoint => !!item)
      : [];
    const route = routeRaw.length > 0 ? routeRaw : [{ ...from }, { ...to }];
    const moved = Math.abs(from.lon - to.lon) > 1e-9 || Math.abs(from.lat - to.lat) > 1e-9;
    const target = position.target ?? null;
    const status = String(movement.status ?? "completed");
    const remaining =
      target === null
        ? null
        : Math.round(haversineKm(to, target) * 100) / 100;
    position.before = { ...from };
    position.after = { ...to };
    position.moved = moved;
    position.route = route.map((point) => ({ ...point }));
    position.distanceKm = Math.round(routeKm(route) * 100) / 100;
    position.target = target ? { ...target } : position.target ?? null;
    position.plannedRoute =
      position.plannedRoute && position.plannedRoute.length > 0
        ? position.plannedRoute
        : [{ ...from }, ...(target ? [{ ...target }] : [])];
    position.remainingKm =
      status === "completed" && remaining !== null && moved ? remaining : remaining;
    position.status = "projected";
    position.level = "projected";
    position.missing = [];
  }
  result.warnings = result.warnings.filter(
    (item) =>
      !["MOVE_ROUTE_MISSING", "MOVE_SPEED_MISSING", "MOVE_TARGET_UNRESOLVED"].includes(
        item.code,
      ),
  );
  result.missing = result.missing.filter(
    (code) =>
      !["MOVE_ROUTE_MISSING", "MOVE_SPEED_MISSING", "MOVE_TARGET_UNRESOLVED"].includes(code),
  );
}

export function safeErrorMessage(message: string): string {
  return message.replace(/PRIVATE_[A-Z0-9_]+/g, "REDACTED").slice(0, 200);
}
