import type { CampaignState } from "../model/campaign.js";
import { seatRegion, seatSide, type GeoPoint, type SeatId, type Side } from "../model/types.js";
import { validateSingleOrder } from "../orders/freeze.js";
import type { OrderAction, OrderCandidate, FrozenOrders, FrozenSeatDecision } from "../orders/types.js";
import { runTrial } from "../simulation/trial.js";
import { digestOf } from "../storage/digest.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import type { RoundWorkFile } from "./work-types.js";
import type { IntakeStage } from "./types.js";
import type { RefereeInput } from "../simulation/types.js";
import type {
  CommandInterpretation,
  CommandInterpretationVersion,
  CommandPreviewAirTask,
  CommandPreviewConflict,
  CommandPreviewExcluded,
  CommandPreviewGroupResult,
  CommandPreviewMember,
  CommandPreviewResult,
  CommandPreviewUnitPosition,
  CommandPreviewWarning,
} from "./command-intent-types.js";
import { buildAirPreview, contactAreasFor } from "./command-preview-effects.js";
import { r2OrderUnit } from './r2-preview.js';
import {
  MOVE_ACTION_TYPES,
  parseGeoPoint,
  previewMovementAction,
} from "./command-preview-movement.js";

import {
  selectGroupMembers,
  groupSelectionDigest,
  sortRefs,
  memberRef,
  actionUnits,
  pendingUnit,
  type GroupPreviewScope,
  type MemberRef,
  type SelectedMember,
} from "./command-preview-group-selection.js";
import {
  baseGroupResult,
  finalizeGroup,
  buildVirtualFrozen,
  checkAdjudicationInput,
  overlayTrialOutcome,
  safeErrorMessage,
} from "./command-preview-group-support.js";
export type { GroupPreviewScope } from "./command-preview-group-selection.js";

export function buildGroupPreview(input: {
  r2?: import('../simulation/r2-campaign-rules.js').R2CampaignRules;
  campaignId: string;
  state: CampaignState;
  round: RoundWorkFile;
  stage: IntakeStage;
  scope: GroupPreviewScope;
  roster: readonly SeatId[];
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest: string;
  perspective: string;
  estimates?: readonly import("./command-preview-perspective.js").ContactEstimate[];
  reconPublication?: import('../reconnaissance/index.js').ReconPublication;
  selectionDigest?: string;
  refereeInput?: RefereeInput;
  resourceRoot?: string;
}): CommandPreviewGroupResult {
  const { state, round, stage, scope } = input;
  const { members, excluded } = selectGroupMembers({
    round,
    stage,
    scope,
    roster: input.roster,
  });
  const selectionDigest = groupSelectionDigest({
    campaignId: input.campaignId,
    round,
    stage,
    scope,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
    members: members.map((item) => item.member),
    excluded,
  });
  if (input.selectionDigest !== undefined && input.selectionDigest !== selectionDigest) {
    throw new RuntimeError(
      "STALE_PREVIEW_SELECTION",
      "联合预演选择的成员或版本已改变，请重新选择",
      { currentSelectionDigest: selectionDigest },
    );
  }
  const result = baseGroupResult({
    campaignId: input.campaignId,
    round,
    stage,
    scope,
    state,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
    selectionDigest,
    members: members.map((item) => item.member),
    excluded,
    ...(input.refereeInput ? { refereeInput: input.refereeInput } : {}),
  });
  if (stage === "orders") {
    // 校验各成员候选；失效候选报告错误，不套用最后一条成功值。
    for (const item of members) {
      try {
        validateSingleOrder(item.candidate as unknown as OrderCandidate, state);
      } catch (error) {
        const runtime = toRuntimeError(error, "INVALID_ORDER");
        result.errors.push({
          code: runtime.code,
          message: safeErrorMessage(runtime.message),
          intentId: item.intent.intentId,
          intentVersion: item.version.version,
        });
      }
    }
  }
  const validMembers = members.filter(
    (item) =>
      !result.errors.some(
        (error) =>
          error.intentId === item.intent.intentId &&
          error.intentVersion === item.version.version,
      ),
  );
  const unitRefs = new Map<string, MemberRef[]>();
  const targetRefs = new Map<string, MemberRef[]>();
  const conflictedUnits = new Set<string>();
  const transferNodes = new Map<string, MemberRef[]>();
  for (const item of validMembers) {
    const candidate = item.candidate as unknown as Partial<OrderCandidate>;
    const candidateUnits = Array.isArray(candidate.units)
      ? candidate.units.filter((unit): unit is string => typeof unit === "string")
      : [];
    const actions = Array.isArray(candidate.actions) ? candidate.actions : [];
    const unitActionMap = new Map<string, string | undefined>();
    for (const action of actions) {
      const target = parseGeoPoint(
        action.parameters?.to ?? action.parameters?.destination ?? action.parameters?.targetPosition,
      );
      for (const unitId of actionUnits(action, candidateUnits)) {
        if (!unitActionMap.has(unitId)) unitActionMap.set(unitId, action.actionId);
        if (parseGeoPoint(
          action.parameters?.to ?? action.parameters?.destination ?? action.parameters?.targetPosition,
        )) {
          const list = targetRefs.get(unitId) ?? [];
          list.push(memberRef(item, action.actionId));
          targetRefs.set(unitId, list);
        }
        void target;
      }
      const targets = [
        action.targetId,
        action.targetUnit,
        ...(Array.isArray(action.targetUnitIds) ? action.targetUnitIds : []),
      ].filter((id): id is string => typeof id === "string" && !!id);
      for (const id of targets) {
        if (candidateUnits.includes(id)) continue;
        const list = targetRefs.get(id) ?? [];
        list.push(memberRef(item, action.actionId));
        targetRefs.set(id, list);
      }
    }
    for (const unitId of candidateUnits) {
      const ref = memberRef(item, unitActionMap.get(unitId));
      const list = unitRefs.get(unitId) ?? [];
      list.push(ref);
      unitRefs.set(unitId, list);
    }
    if (candidate.kind === "transfer" && candidate.transfer) {
      const list = transferNodes.get(candidate.transfer.nodeId) ?? [];
      list.push(memberRef(item));
      transferNodes.set(candidate.transfer.nodeId, list);
    }
  }
  for (const [unitId, refs] of [...unitRefs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const uniqueIntents = new Set(refs.map((ref) => ref.intentId));
    if (uniqueIntents.size > 1) {
      conflictedUnits.add(unitId);
      const orderedRefs = sortRefs(refs);
      const conflict: CommandPreviewConflict = {
        code: "UNIT_REUSED",
        message: "同一单位被多条命令重复占用，预演不按最后一条覆盖",
        members: orderedRefs,
        intentIds: [...new Set(orderedRefs.map((ref) => ref.intentId))],
        unitId,
        resource: unitId,
        seats: [...new Set(orderedRefs.map((ref) => ref.seat))],
      };
      result.conflicts.push(conflict);
      result.warnings.push({
        code: "UNIT_REUSED",
        message: conflict.message,
        unitId,
        blocking: true,
      });
      result.missing.push("UNIT_REUSED");
    }
  }
  for (const [targetId, refs] of [...targetRefs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sides = new Set(refs.map((ref) => seatSide(ref.seat)));
    if (sides.size > 1 && !conflictedUnits.has(targetId)) {
      const orderedRefs = sortRefs(refs);
      result.conflicts.push({
        code: "POSSIBLE_CONTACT",
        message: "双方命令指向同一目标或相互接触，需裁判裁定",
        members: orderedRefs,
        intentIds: [...new Set(orderedRefs.map((ref) => ref.intentId))],
        resource: targetId,
        seats: [...new Set(refs.map((ref) => ref.seat))],
      });
    }
  }
  for (const [nodeId, refs] of transferNodes) {
    if (refs.length > 1) {
      const conflict: CommandPreviewConflict = {
        code: "TRANSFER_CONFLICT",
        message: "同一编制节点收到多条转隶命令",
        members: refs,
        intentIds: [...new Set(refs.map((ref) => ref.intentId))],
        resource: nodeId,
        seats: [...new Set(refs.map((ref) => ref.seat))],
      };
      result.conflicts.push(conflict);
      result.warnings.push({
        code: "TRANSFER_CONFLICT",
        message: conflict.message,
        blocking: true,
      });
      result.missing.push("TRANSFER_CONFLICT");
    }
  }

  // 按隔离副本处理配属和地面机动；总部命令在应用顺序中优先。
  let working = structuredClone(state);
  const applyOrder = [...validMembers].sort((a, b) => {
    const aHq = seatRegion(a.intent.seat) === "hq" ? 0 : 1;
    const bHq = seatRegion(b.intent.seat) === "hq" ? 0 : 1;
    return aHq - bHq || a.intent.seat.localeCompare(b.intent.seat) || a.intent.intentId.localeCompare(b.intent.intentId);
  });
  const refsByKey = new Map<string, MemberRef>();
  for (const item of applyOrder) {
    refsByKey.set(`${item.intent.intentId}:${item.version.version}`, memberRef(item));
  }
  // 配属：在副本上应用不冲突的转隶指令。
  for (const item of applyOrder) {
    const candidate = item.candidate as unknown as Partial<OrderCandidate>;
    if (candidate.kind !== "transfer" || !candidate.transfer) continue;
    const nodeId = candidate.transfer.nodeId;
    const refs = transferNodes.get(nodeId) ?? [];
    if (refs.length > 1) continue;
    working.commandAssignments[nodeId] = candidate.transfer.toSeat;
  }
  for (const item of applyOrder) {
    const candidate = item.candidate as unknown as Partial<OrderCandidate>;
    const candidateUnits = Array.isArray(candidate.units)
      ? candidate.units.filter((unit): unit is string => typeof unit === "string")
      : [];
    if (stage === "recon") {
      const rawCandidate = item.candidate as Record<string, unknown>;
      const force = rawCandidate.force as { unitIds?: unknown } | undefined;
      const unitIds = Array.isArray(force?.unitIds)
        ? force.unitIds.filter((id): id is string => typeof id === "string")
        : [];
      for (const unitId of unitIds) {
        const unit = working.units[unitId];
        if (!unit) {
          result.errors.push({
            code: "MISSING_UNIT",
            message: "侦察兵力不在当前正式盘面部署中",
            unitId,
            intentId: item.intent.intentId,
            intentVersion: item.version.version,
          });
          continue;
        }
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: null,
            missing: ["RECON_PENDING_RULING"],
            refs: {
              intentId: item.intent.intentId,
              intentVersion: item.version.version,
            },
          }),
        );
      }
      if (rawCandidate.kind === "recon") {
        result.warnings.push({
          code: "RECON_PENDING_RULING",
          message: "侦察请求需 GM 裁定并发布，联合预演不消耗资源或生成情报",
          blocking: true,
          intentId: item.intent.intentId,
          intentVersion: item.version.version,
        });
        result.missing.push("RECON_PENDING_RULING");
      }
      continue;
    }
    if (candidate.kind === "request" || candidate.kind === "transfer") {
      const code = candidate.kind === "request" ? "REQUEST_PENDING_RULING" : "TRANSFER_PENDING_RULING";
      result.warnings.push({
        code,
        message: candidate.kind === "request" ? "申请类命令待裁判" : "转隶命令按正式裁定处理",
        blocking: true,
        intentId: item.intent.intentId,
        intentVersion: item.version.version,
      });
      result.missing.push(code);
      for (const unitId of candidateUnits) {
        const unit = working.units[unitId];
        if (!unit) {
          result.errors.push({
            code: "MISSING_UNIT",
            message: "受令单位不在当前正式盘面部署中",
            unitId,
            intentId: item.intent.intentId,
            intentVersion: item.version.version,
          });
          continue;
        }
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: null,
            missing: [code],
            refs: {
              intentId: item.intent.intentId,
              intentVersion: item.version.version,
            },
          }),
        );
      }
      continue;
    }
    const actions = Array.isArray(candidate.actions) ? candidate.actions : [];
    for (const unitId of candidateUnits) {
      const unit = input.r2 ? r2OrderUnit(working,unitId) : working.units[unitId];
      if (!unit) {
        result.errors.push({
          code: "MISSING_UNIT",
          message: "受令单位不在当前正式盘面部署中",
          unitId,
          intentId: item.intent.intentId,
          intentVersion: item.version.version,
        });
        continue;
      }
      const action = actions.find((entry) =>
        actionUnits(entry, candidateUnits).includes(unitId),
      );
      const params =
        action?.parameters && typeof action.parameters === "object"
          ? (action.parameters as Record<string, unknown>)
          : {};
      const target = parseGeoPoint(
        params.to ?? params.destination ?? params.targetPosition,
      );
      const refs = {
        intentId: item.intent.intentId,
        intentVersion: item.version.version,
        ...(action ? { actionId: action.actionId } : {}),
      };
      if (conflictedUnits.has(unitId)) {
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: target ?? null,
            missing: ["UNIT_REUSED"],
            refs,
          }),
        );
        continue;
      }
      if (!action) {
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: null,
            missing: ["MOVE_TARGET_UNRESOLVED"],
            refs,
          }),
        );
        result.warnings.push({
          code: "MOVE_TARGET_UNRESOLVED",
          message: "命令未包含结构化行动，位置按正式现状显示并标记待裁判",
          unitId,
          blocking: true,
          ...refs,
        });
        result.missing.push("MOVE_TARGET_UNRESOLVED");
        continue;
      }
      const type = String(action.type ?? "").toLowerCase();
      if (!input.r2 && !MOVE_ACTION_TYPES.has(type)) {
        const code =
          type.includes("recon") || type.includes("scout")
            ? "RECON_PENDING_RULING"
            : type.includes("transfer")
              ? "TRANSFER_PENDING_RULING"
              : "COMPLEX_ACTION_PENDING_RULING";
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: target ?? null,
            missing: [code],
            refs,
          }),
        );
        result.warnings.push({
          code,
          message:
            code === "RECON_PENDING_RULING"
              ? "侦察行动待裁判，不产生侦察结果"
              : code === "TRANSFER_PENDING_RULING"
                ? "转隶行动待正式裁定，不移动单位"
                : "复杂行动待裁判，不移动单位",
          unitId,
          blocking: true,
          ...refs,
        });
        result.missing.push(code);
        continue;
      }
      const outcome = previewMovementAction({
        r2:input.r2, seat:item.intent.seat,
        state: working,
        round,
        action,
        unit,
        parameters: params,
        ...(target ? { target } : {}),
        ...(action.actionId ? { actionId: action.actionId } : {}),
        intentId: item.intent.intentId,
        intentVersion: item.version.version,
      });
      if (outcome.kind === "projected") {
        result.unitPositions.push(outcome.position);
        working = outcome.stateAfter;
      } else if (outcome.kind === "pending") {
        result.unitPositions.push(outcome.position);
        for (const code of outcome.warningCodes) {
          result.warnings.push({
            code,
            message: "机动条件不足，仅保留目标意图并标记待裁判",
            unitId,
            blocking: true,
            ...refs,
          });
        }
        result.missing.push(...outcome.missing);
      } else {
        result.errors.push({
          code: outcome.code,
          message: safeErrorMessage(outcome.message),
          unitId,
          ...refs,
        });
        result.unitPositions.push(
          pendingUnit({
            unit,
            target: outcome.target ?? target ?? null,
            missing: [outcome.code],
            refs,
          }),
        );
      }
    }
  }

  // 航空任务、共享份额与合计架次预算；总部/优先顺序优先计入。
  const airMembers = [...validMembers].sort((a, b) => {
    const aHq = seatRegion(a.intent.seat) === "hq" ? 0 : 1;
    const bHq = seatRegion(b.intent.seat) === "hq" ? 0 : 1;
    return aHq - bHq || a.intent.seat.localeCompare(b.intent.seat) || a.intent.intentId.localeCompare(b.intent.intentId);
  });
  const shareRefs = new Map<string, MemberRef[]>();
  const sideAirRefs: Record<Side, MemberRef[]> = { red: [], blue: [] };
  const sideEffective: Record<Side, number> = { red: 0, blue: 0 };
  for (const item of airMembers) {
    const preview = buildAirPreview({
      state,
      round,
      seat: item.intent.seat,
      candidate: item.candidate,
      stage,
      intentId: item.intent.intentId,
      intentVersion: item.version.version,
    });
    result.airTasks.push(...preview.airTasks);
    result.warnings.push(...preview.warnings.filter((w) => w.code !== "SORTIE_CAPACITY_EXCEEDED"));
    result.errors.push(...preview.errors.filter((e) => e.code !== "SORTIE_CAPACITY_EXCEEDED"));
    result.missing.push(...preview.missing.filter((code) => code !== "SORTIE_CAPACITY_EXCEEDED"));
    for (const task of preview.airTasks) {
      const ref: MemberRef = {
        intentId: task.intentId ?? item.intent.intentId,
        intentVersion: task.intentVersion ?? item.version.version,
        seat: item.intent.seat,
        ...(task.actionId ? { actionId: task.actionId } : {}),
      };
      const shareList = shareRefs.get(task.shareId) ?? [];
      shareList.push(ref);
      shareRefs.set(task.shareId, shareList);
      sideAirRefs[item.intent.seat.startsWith("red:") ? "red" : "blue"].push(ref);
      sideEffective[item.intent.seat.startsWith("red:") ? "red" : "blue"] += task.effectiveSorties ?? 0;
    }
  }
  for (const [shareId, refs] of [...shareRefs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const uniqueIntents = new Set(refs.map((ref) => ref.intentId));
    if (uniqueIntents.size > 1) {
      const orderedRefs = sortRefs(refs);
      const conflict: CommandPreviewConflict = {
        code: "SHARE_REUSED",
        message: "共享航空份额被多条命令重复使用",
        members: orderedRefs,
        intentIds: [...new Set(orderedRefs.map((ref) => ref.intentId))],
        shareId,
        resource: shareId,
        seats: [...new Set(orderedRefs.map((ref) => ref.seat))],
      };
      result.conflicts.push(conflict);
      result.warnings.push({
        code: "SHARE_REUSED",
        message: conflict.message,
        shareId,
        blocking: true,
      });
      result.missing.push("SHARE_REUSED");
    }
  }
  const adjudicationAvailable = input.refereeInput?.air?.adjudication?.availableSorties as
    | Partial<Record<Side, number>>
    | undefined;
  for (const side of ["red", "blue"] as const) {
    const refs = sideAirRefs[side];
    if (refs.length === 0) continue;
    const available =
      (typeof adjudicationAvailable?.[side] === "number" &&
      Number.isFinite(adjudicationAvailable[side])
        ? adjudicationAvailable[side]
        : undefined) ??
      (typeof round.reconConfig?.availableSorties?.[side] === "number"
        ? round.reconConfig.availableSorties[side]
        : undefined) ??
      (state.r1?.airCards?.cards
        ? state.r1.airCards.cards
            .filter((card) => card.side === side)
            .reduce((sum, card) => {
              const rawCapacity = (card as Record<string, unknown>).capacity;
              const capacity = typeof rawCapacity === "number" ? rawCapacity : card.maxSorties;
              return sum + Math.max(0, Number.isFinite(capacity) ? capacity : 0);
            }, 0)
        : undefined);
    if (available === undefined) {
      result.missing.push("AIR_SORTIES_BUDGET");
      result.warnings.push({
        code: "AIR_SORTIES_BUDGET_MISSING",
        message: "缺少可用架次预算或裁判航空裁定，仅报告缺项",
        blocking: true,
        ...(refs[0] ? { intentId: refs[0].intentId, intentVersion: refs[0].intentVersion } : {}),
      });
      continue;
    }
    const required = sideEffective[side];
    if (required > available) {
      const orderedRefs = sortRefs(refs);
      const conflict: CommandPreviewConflict = {
        code: "SORTIE_CAPACITY_EXCEEDED",
        message: `${side === "red" ? "红方" : "蓝方"}航空分配合计有效架次超过可用资源`,
        members: orderedRefs,
        intentIds: [...new Set(orderedRefs.map((ref) => ref.intentId))],
        resource: `${side}:sorties`,
        seats: [...new Set(orderedRefs.map((ref) => ref.seat))],
        available,
        required,
      };
      result.conflicts.push(conflict);
      result.warnings.push({
        code: "SORTIE_CAPACITY_EXCEEDED",
        message: conflict.message,
        blocking: true,
      });
      result.missing.push("SORTIE_CAPACITY_EXCEEDED");
    }
  }

  checkAdjudicationInput(result, round, input.refereeInput);
  if (stage === 'orders') {
    for (const seat of input.roster) {
      if (scope.kind === 'seat' && seat !== scope.seat) continue;
      if (scope.kind === 'side' && seatSide(seat) !== scope.side) continue;
      const entries = validMembers.filter(item => item.intent.seat === seat);
      if (entries.length === 0) result.missing.push(`orders.${seat}`);
      if (entries.length > 1) {
        result.conflicts.push({
          code: 'MULTIPLE_CONFIRMED_ORDERS',
          message: '同席多条有效候选无法合成一份冻结原令，请先选择或合并',
          seats: [seat],
          members: entries.map(item => memberRef(item)),
          intentIds: entries.map(item => item.intent.intentId),
        });
      }
    }
  }
  const hasBlockingConflict = result.conflicts.some((conflict) =>
    ["MULTIPLE_CONFIRMED_ORDERS", "UNIT_REUSED", "SHARE_REUSED", "SORTIE_CAPACITY_EXCEEDED", "TRANSFER_CONFLICT"].includes(
      conflict.code,
    ),
  );
  if (
    input.refereeInput &&
    !hasBlockingConflict &&
    result.errors.length === 0 &&
    scope.kind === 'campaign' &&
    validMembers.length === input.roster.length &&
    stage === "orders"
  ) {
      try {
        const virtual = buildVirtualFrozen(round, validMembers, state);
        const trialResult = runTrial(structuredClone(state), virtual, input.refereeInput, {
          reconPublication: input.reconPublication,
          ...(input.resourceRoot ? { resourceRoot: input.resourceRoot } : {}),
          trialId: `preview-H${String(round.openingHour).padStart(3, "0")}`,
        });
        overlayTrialOutcome(result, trialResult);
      } catch (error) {
        const runtime = toRuntimeError(error, "PREVIEW_TRIAL_FAILED");
        const missing = Array.isArray(runtime.details?.missing)
          ? (runtime.details.missing as unknown[]).filter(
              (item): item is string => typeof item === "string",
            )
          : [];
        if (missing.length > 0) {
          result.missing.push(...missing);
          result.warnings.push({
            code: "ADJUDICATION_INPUT_MISSING",
            message: "裁判输入缺少必要裁定条件，联合预演仅报告缺项",
            blocking: true,
          });
        } else if (
          runtime.code === "MISSING_AIR_ADJUDICATION" ||
          runtime.code === "NEEDS_RULING"
        ) {
          result.missing.push(runtime.code);
          result.warnings.push({
            code: "ADJUDICATION_INPUT_MISSING",
            message: "裁判输入缺少必要裁定条件，联合预演仅报告缺项",
            blocking: true,
          });
        } else if (
          ["SORTIE_CAPACITY_EXCEEDED", "RESOURCE_CONFLICT", "DUPLICATE_ALLOCATION"].includes(
            runtime.code,
          )
        ) {
          result.conflicts.push({
            code: runtime.code,
            message: "正式规则试算报告资源或架次冲突",
            members: validMembers.map((item) => memberRef(item)),
            intentIds: validMembers.map((item) => item.intent.intentId),
            resource: typeof runtime.details?.shareId === "string"
              ? runtime.details.shareId
              : typeof runtime.details?.unitId === "string"
                ? runtime.details.unitId
                : undefined,
          });
          result.warnings.push({
            code: runtime.code,
            message: "正式规则试算报告资源或架次冲突",
            blocking: true,
          });
          result.missing.push(runtime.code);
        } else {
          result.missing.push(runtime.code);
          result.warnings.push({
            code: "ADJUDICATION_INPUT_MISSING",
            message: "内存试算缺少必要裁判条件或未完成，仅报告缺项",
            blocking: true,
          });
        }
      }
  }
  if (result.errors.length === 0) {
    result.contactAreas = contactAreasFor(
      working,
      result.unitPositions,
      round.targetHour,
      result.warnings,
      input.estimates,
    );
  }
  return finalizeGroup(result);
}

void (null as unknown as CommandPreviewResult | CommandPreviewAirTask | CommandPreviewWarning | undefined);
