import { seatRegion, seatSide, type GeoPoint, type SeatId, type Side } from "../model/types.js";
import type { RoundWorkFile } from "./work-types.js";
import type { IntakeStage } from "./types.js";
import type { OrderAction } from "../orders/types.js";
import type {
  CommandInterpretation,
  CommandInterpretationVersion,
  CommandPreviewExcluded,
  CommandPreviewMember,
  CommandPreviewUnitPosition,
} from "./command-intent-types.js";
import { digestOf } from "../storage/digest.js";

export interface GroupPreviewScope {
  kind: "seat" | "side" | "campaign";
  seat?: SeatId;
  side?: Side;
}

export function actionUnits(action: OrderAction, candidateUnits: string[]): string[] {
  const explicit = action.targetUnitIds ?? (action.targetUnit ? [action.targetUnit] : []);
  return explicit.length > 0 ? explicit : candidateUnits;
}

export function sortRefs(refs: MemberRef[]): MemberRef[] {
  return [...refs].sort((a, b) => {
    const aHq = seatRegion(a.seat) === "hq" ? 0 : 1;
    const bHq = seatRegion(b.seat) === "hq" ? 0 : 1;
    return (
      aHq - bHq ||
      a.seat.localeCompare(b.seat) ||
      a.intentId.localeCompare(b.intentId) ||
      (a.actionId ?? "").localeCompare(b.actionId ?? "")
    );
  });
}

export function memberRef(member: SelectedMember, actionId?: string): MemberRef {
  return {
    intentId: member.intent.intentId,
    intentVersion: member.version.version,
    seat: member.intent.seat,
    ...(actionId ? { actionId } : {}),
  };
}

export function pendingUnit(input: {
  unit: { id: string; name?: string; side: Side; location: GeoPoint };
  target: GeoPoint | null;
  missing: string[];
  refs: PermanentRef;
}): CommandPreviewUnitPosition {
  const before = { ...input.unit.location };
  return {
    unitId: input.unit.id,
    name: input.unit.name,
    side: input.unit.side,
    before,
    after: { ...before },
    moved: false,
    distanceKm: 0,
    route: [{ ...before }],
    status: "pending_ruling",
    level: "intent",
    target: input.target ? { ...input.target } : null,
    plannedRoute: input.target ? [{ ...before }, { ...input.target }] : [{ ...before }],
    remainingKm: null,
    ...input.refs,
    missing: [...new Set(input.missing)],
  };
}

interface PermanentRef {
  intentId?: string;
  intentVersion?: number;
  actionId?: string;
}

export function selectGroupMembers(input: {
  round: RoundWorkFile;
  stage: IntakeStage;
  scope: GroupPreviewScope;
  roster: readonly SeatId[];
}): { members: SelectedMember[]; excluded: CommandPreviewExcluded[] } {
  const allowedSeats = new Set<SeatId>();
  if (input.scope.kind === "seat") {
    if (input.scope.seat) allowedSeats.add(input.scope.seat);
  } else if (input.scope.kind === "side") {
    for (const seat of input.roster) {
      if (seatSide(seat) === input.scope.side) allowedSeats.add(seat);
    }
  } else {
    for (const seat of input.roster) allowedSeats.add(seat);
  }
  const intents = Object.values(input.round.commandInterpretations ?? {})
    .filter((intent) => intent.stage === input.stage && allowedSeats.has(intent.seat))
    .sort(
      (a, b) =>
        a.seat.localeCompare(b.seat) ||
        a.intentId.localeCompare(b.intentId),
    );
  const members: SelectedMember[] = [];
  const excluded: CommandPreviewExcluded[] = [];
  for (const intent of intents) {
    const version = intent.versions.find((item) => item.version === intent.currentVersion);
    if (!version) {
      excluded.push({
        intentId: intent.intentId,
        version: intent.currentVersion,
        seat: intent.seat,
        stage: intent.stage,
        status: intent.status,
        reason: "MISSING_CURRENT_VERSION",
      });
      continue;
    }
    let reason: string | undefined;
    if (intent.status === "withdrawn") reason = "WITHDRAWN";
    else if (intent.status === "returned") reason = "RETURNED";
    else if (
      intent.status === "needs_clarification" ||
      version.openQuestions.length > 0 ||
      !version.candidate
    ) {
      reason = "NEEDS_CLARIFICATION";
    }
    if (reason) {
      excluded.push({
        intentId: intent.intentId,
        version: version.version,
        seat: intent.seat,
        stage: intent.stage,
        status: intent.status,
        reason,
      });
      continue;
    }
    const candidate = version.candidate!;
    const actionIds = Array.isArray(candidate.actions)
      ? candidate.actions
          .map((item) =>
            item && typeof item === "object" && typeof (item as { actionId?: unknown }).actionId === "string"
              ? (item as { actionId: string }).actionId
              : undefined,
          )
          .filter((item): item is string => !!item)
      : [];
    members.push({
      intent,
      version,
      candidate,
      member: {
        intentId: intent.intentId,
        intentVersion: version.version,
        contentDigest: version.contentDigest,
        seat: intent.seat,
        stage: intent.stage,
        status: intent.status,
        actionIds,
      },
    });
  }
  return { members, excluded };
}

export function groupSelectionDigest(input: {
  campaignId: string;
  round: RoundWorkFile;
  stage: IntakeStage;
  scope: GroupPreviewScope;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest: string;
  perspective: string;
  members: CommandPreviewMember[];
  excluded: CommandPreviewExcluded[];
}): string {
  return digestOf({
    campaignId: input.campaignId,
    openingHour: input.round.openingHour,
    stage: input.stage,
    scope: input.scope.kind,
    ...(input.scope.seat ? { seat: input.scope.seat } : {}),
    ...(input.scope.side ? { side: input.scope.side } : {}),
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
    excluded: input.excluded,
    members: input.members.map((item) => [
      item.status,
      item.intentId,
      item.intentVersion,
      item.contentDigest,
    ]),
  });
}


export interface MemberRef {
  intentId: string;
  intentVersion: number;
  seat: SeatId;
  actionId?: string;
}

export interface SelectedMember {
  intent: CommandInterpretation;
  version: CommandInterpretationVersion;
  member: CommandPreviewMember;
  candidate: Record<string, unknown>;
}
