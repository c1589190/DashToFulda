import { activeSeats } from "../model/types.js";
import type { CampaignState } from "../model/campaign.js";
import { RuntimeError } from "../runtime/errors.js";
import { verifyFrozenOrders } from "../orders/index.js";
import { verifyFrozenReconOrders } from "../reconnaissance/freeze.js";
import { verifyReconPublication } from "../reconnaissance/sign.js";
import { resolveR1Rules, computeR1RulesContentDigest } from "../simulation/r1-rules.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import type { FrozenSeatDecision } from "../orders/types.js";
import type { FrozenReconOrders, ReconRefereeInput } from "../reconnaissance/types.js";
import type { RefereeInput } from "../simulation/types.js";
import type { RoundHistoryFile } from "../storage/types.js";
import {
  branchContainsNode,
  branchLineage,
  type TimelineView,
} from "./store.js";
import type {
  ReplayPlanGap,
  ReplayStepRecord,
  TimelineBranchRecord,
  TimelineNodeRecord,
} from "./types.js";

export interface ReplayPlan {
  sourceBranch: TimelineBranchRecord;
  sourceHeadNodeId: string;
  targetNode: TimelineNodeRecord;
  sourceNode: TimelineNodeRecord;
  steps: ReplayStepRecord[];
  sourceCorrections: Array<{
    nodeId: string;
    hour: number;
    correctionId?: string;
    reason?: string;
    applied: false;
  }>;
}

function orderDigestOf(decision: FrozenSeatDecision): string {
  return digestOf({
    candidateId: decision.candidateId,
    kind: decision.kind,
    units: [...decision.units],
    ...(decision.airOrders !== undefined ? { airOrders: decision.airOrders } : {}),
    ...(decision.publicIntent ? { publicIntent: decision.publicIntent } : {}),
    ...(decision.text !== undefined ? { text: decision.text } : {}),
    ...(decision.transfer ? { transfer: decision.transfer } : {}),
    ...(decision.version !== undefined ? { version: decision.version } : {}),
    ...(decision.actions ? { actions: decision.actions } : {}),
  });
}

export function rulePathOf(history: RoundHistoryFile): import("./types.js").RulePath {
  return history.rulesVersion === "R2" ? "R2" : history.rulesVersion !== undefined ? "R1" : "traditional";
}

export function validateRefereeForRulePath(
  refereeInput: RefereeInput,
  rulePath: import("./types.js").RulePath,
  expected: { rulesVersion?: string; rulesDigest?: string },
): ReplayPlanGap[] {
  const gaps: ReplayPlanGap[] = [];
  if (!refereeInput || typeof refereeInput !== "object") {
    return [
      {
        code: "REFEREE_INPUT_MISSING",
        message: "缺少裁判输入",
        blocking: true,
        missing: ["refereeInput"],
      },
    ];
  }
  if (
    typeof refereeInput.turn !== "number" ||
    typeof refereeInput.targetTurn !== "number" ||
    !refereeInput.air ||
    !refereeInput.ground ||
    !Array.isArray(refereeInput.strikes)
  ) {
    gaps.push({
      code: "REFEREE_INPUT_INVALID",
      message: "裁判输入缺少必要字段",
      blocking: true,
    });
  }
  if (rulePath === "R2") {
    if (refereeInput.rulesVersion !== "R2" || !refereeInput.rules || refereeInput.rulesDigest !== expected.rulesDigest || digestOf(refereeInput.rules) !== expected.rulesDigest) {
      gaps.push({ code: "RULES_DIGEST_MISMATCH", message: "R2 重推必须沿用原轮锁定规则清单", blocking: true });
    }
  } else if (rulePath === "R1") {
    if (
      refereeInput.rulesVersion === undefined ||
      refereeInput.rulesDigest === undefined ||
      refereeInput.rules === undefined
    ) {
      gaps.push({
        code: "RULES_UNAVAILABLE",
        message: "规则版本、摘要或内容缺失",
        blocking: true,
        missing: [
          ...(refereeInput.rulesVersion === undefined ? ["rulesVersion"] : []),
          ...(refereeInput.rulesDigest === undefined ? ["rulesDigest"] : []),
          ...(refereeInput.rules === undefined ? ["rules"] : []),
        ],
      });
    } else {
      if (expected.rulesVersion && refereeInput.rulesVersion !== expected.rulesVersion) {
        gaps.push({
          code: "RULE_PATH_MISMATCH",
          message: "裁判输入规则版本与原轮不一致",
          blocking: true,
        });
      }
      if (expected.rulesDigest && refereeInput.rulesDigest !== expected.rulesDigest) {
        gaps.push({
          code: "RULES_DIGEST_MISMATCH",
          message: "裁判输入规则摘要与原轮不一致",
          blocking: true,
        });
      }
      try {
        resolveR1Rules(refereeInput);
      } catch (error) {
        gaps.push({
          code: "RULES_UNAVAILABLE",
          message: error instanceof Error ? error.message : "规则版本不可用",
          blocking: true,
        });
      }
      if (
        expected.rulesDigest &&
        computeR1RulesContentDigest(refereeInput.rules) !== expected.rulesDigest
      ) {
        gaps.push({
          code: "RULES_DIGEST_MISMATCH",
          message: "规则内容摘要与原轮不一致",
          blocking: true,
        });
      }
    }
  } else if (
    refereeInput.rulesVersion !== undefined ||
    (refereeInput.r1 as { rulesVersion?: string } | undefined)?.rulesVersion !== undefined
  ) {
    gaps.push({
      code: "RULE_PATH_MISMATCH",
      message: "原轮为传统裁判，重推不得悄然切换规则路径",
      blocking: true,
    });
  }
  return gaps;
}

function stepGapsForHistory(
  history: RoundHistoryFile,
  sourceNode: TimelineNodeRecord,
  expectedOpeningHour: number,
  startState: CampaignState,
): {
  gaps: ReplayPlanGap[];
  step: Omit<ReplayStepRecord, "status">;
  sourceFrozenRecon?: FrozenReconOrders;
  sourceReconRefereeInput?: ReconRefereeInput;
} {
  const gaps: ReplayPlanGap[] = [];
  const openingHour = history.openingHour;
  const closingHour = history.closingHour;
  if (
    openingHour !== expectedOpeningHour ||
    closingHour !== sourceNode.hour ||
    closingHour <= openingHour
  ) {
    gaps.push({
      code: "REPLAY_ROUND_GAP",
      message: `源线轮次缺口：期望 H+${expectedOpeningHour} 起，实际 H+${openingHour}→H+${closingHour}`,
      blocking: true,
    });
  }
  if (history.ordersDigest !== history.frozenOrders.digest) {
    gaps.push({
      code: "SOURCE_ORDERS_INVALID",
      message: "冻结原令摘要与轮次历史不一致",
      blocking: true,
    });
  }
  try {
    verifyFrozenOrders(history.frozenOrders);
  } catch {
    gaps.push({
      code: "SOURCE_ORDERS_INVALID",
      message: "冻结原令摘要校验失败",
      blocking: true,
    });
  }
  if (history.frozenOrders.campaignId !== history.campaignId || history.frozenOrders.turn !== openingHour) {
    gaps.push({
      code: "SOURCE_ORDERS_INVALID",
      message: "冻结原令与轮次战局或时窗不一致",
      blocking: true,
    });
  }
  const orderItems = [];
  const decisions = history.frozenOrders.decisions;
  for (const seat of [...Object.keys(decisions)].sort()) {
    const decision = decisions[seat as keyof typeof decisions]!;
    const textPresent = decision.text !== undefined && decision.text.trim().length > 0;
    if (!decision.orderDigest) {
      gaps.push({
        code: "ORDER_ITEM_DIGEST_MISSING",
        message: `席位 ${seat} 原令缺少逐项摘要`,
        blocking: true,
        details: { seat, candidateId: decision.candidateId },
      });
    } else if (orderDigestOf(decision) !== decision.orderDigest) {
      gaps.push({
        code: "ORDER_ITEM_DIGEST_MISMATCH",
        message: `席位 ${seat} 原令逐项摘要不一致`,
        blocking: true,
        details: { seat, candidateId: decision.candidateId },
      });
    }
    if (!textPresent) {
      gaps.push({
        code: "ORDER_TEXT_MISSING",
        message: `席位 ${seat} 原令未保存原文，仅保留结构化负载与摘要`,
        blocking: false,
        details: { seat, candidateId: decision.candidateId },
      });
    }
    orderItems.push({
      seat,
      candidateId: decision.candidateId,
      kind: decision.kind,
      confirmedBy: structuredClone(decision.confirmedBy),
      ...(decision.orderDigest ? { orderDigest: decision.orderDigest } : {}),
      textPresent,
      actionIds: (decision.actions ?? []).map((action) => action.actionId),
    });
  }
  const expectedSeats = activeSeats(startState.formations);
  const missingSeats = expectedSeats.filter((seat) => !Object.hasOwn(decisions, seat));
  if (missingSeats.length > 0) {
    gaps.push({
      code: "SOURCE_ORDERS_INCOMPLETE",
      message: `原轮冻结原令缺少席位：${missingSeats.join(", ")}`,
      blocking: true,
      details: { missingSeats },
    });
  }
  const rulePath = rulePathOf(history);
  const refereeInput = history.refereeInput;
  if (
    !refereeInput ||
    refereeInput.turn !== openingHour ||
    refereeInput.targetTurn !== closingHour
  ) {
    gaps.push({
      code: "REFEREE_INPUT_INVALID",
      message: "原轮裁判输入时窗与轮次不一致",
      blocking: true,
    });
  }
  gaps.push(
    ...validateRefereeForRulePath(refereeInput, rulePath, {
      ...(history.rulesVersion ? { rulesVersion: history.rulesVersion } : {}),
      ...(history.rulesDigest ? { rulesDigest: history.rulesDigest } : {}),
    }),
  );
  const reconRequired = Boolean(
    history.frozenOrders.reconDigest ||
      history.reconDigest ||
      history.reconPublication,
  );
  const sourceReconDigest =
    history.reconDigest ?? history.reconPublication?.signature.digest;
  if (reconRequired) {
    if (!history.frozenRecon || !history.reconRefereeInput) {
      gaps.push({
        code: "RECON_INPUT_MISSING",
        message: "原轮绑定了前置侦察，但旧档未保存可重放的侦察决定或裁定输入",
        blocking: true,
        details: {
          hasFrozenReconInput: Boolean(history.frozenRecon),
          hasReconRefereeInput: Boolean(history.reconRefereeInput),
        },
      });
    } else {
      try {
        verifyFrozenReconOrders(history.frozenRecon);
      } catch {
        gaps.push({
          code: "SOURCE_ORDERS_INVALID",
          message: "原轮侦察冻结原令摘要不一致",
          blocking: true,
        });
      }
      if (
        history.frozenRecon.campaignId !== history.campaignId ||
        history.frozenRecon.turn !== openingHour ||
        history.reconRefereeInput.turn !== openingHour ||
        history.reconRefereeInput.targetTurn !== closingHour
      ) {
        gaps.push({
          code: "SOURCE_ORDERS_INVALID",
          message: "原轮侦察输入时窗不一致",
          blocking: true,
        });
      }
    }
    if (
      sourceReconDigest &&
      history.frozenOrders.reconDigest !== sourceReconDigest
    ) {
      gaps.push({
        code: "RECON_BINDING_MISMATCH",
        message: "正式命令绑定的侦察摘要与原轮发布不一致",
        blocking: true,
      });
    }
    if (history.reconPublication) {
      try {
        verifyReconPublication(history.reconPublication);
      } catch {
        gaps.push({
          code: "RECON_PUBLICATION_INVALID",
          message: "原轮侦察发布签名或摘要无效",
          blocking: true,
        });
      }
    }
  }
  return {
    gaps,
    step: {
      stepIndex: 0,
      sourceNodeId: sourceNode.nodeId,
      sourceHistoryDigest: history.digest,
      sourceTrialId: history.trialId,
      openingHour,
      closingHour,
      sourceOrdersDigest: history.ordersDigest,
      orderItems,
      rulePath,
      ...(history.rulesVersion ? { rulesVersion: history.rulesVersion } : {}),
      ...(history.rulesDigest ? { rulesDigest: history.rulesDigest } : {}),
      recon: {
        required: reconRequired,
        ...(sourceReconDigest ? { sourceReconDigest } : {}),
        hasFrozenReconInput: Boolean(history.frozenRecon),
        hasReconRefereeInput: Boolean(history.reconRefereeInput),
      },
      gaps,
    },
    ...(history.frozenRecon ? { sourceFrozenRecon: history.frozenRecon } : {}),
    ...(history.reconRefereeInput ? { sourceReconRefereeInput: history.reconRefereeInput } : {}),
  };
}

export function buildReplayPlan(
  saveDir: string,
  view: TimelineView,
  options: {
    targetBranch: TimelineBranchRecord;
    startNode: TimelineNodeRecord;
    startState: CampaignState;
    sourceBranchId?: string;
    targetNodeId: string;
  },
): ReplayPlan {
  const targetNode = view.nodes.get(options.targetNodeId);
  if (!targetNode) {
    throw new RuntimeError("UNKNOWN_NODE", "目标节点不存在", {
      nodeId: options.targetNodeId,
    });
  }
  let sourceBranch: TimelineBranchRecord | undefined;
  if (options.sourceBranchId) {
    sourceBranch = view.branches.get(options.sourceBranchId);
    if (!sourceBranch) {
      throw new RuntimeError("UNKNOWN_BRANCH", "源分支不存在", {
        branchId: options.sourceBranchId,
      });
    }
    if (!branchContainsNode(view, sourceBranch, targetNode.nodeId)) {
      throw new RuntimeError("UNKNOWN_NODE", "目标节点不属于指定源分支", {
        nodeId: targetNode.nodeId,
        branchId: sourceBranch.branchId,
      });
    }
  } else {
    const candidates = [...view.branches.values()].filter((branch) =>
      branchContainsNode(view, branch, targetNode.nodeId),
    );
    const formal = candidates.find((branch) => branch.branchId === view.formalBranchId);
    sourceBranch = formal ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (!sourceBranch) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "目标节点属于多个分支，请指定源分支", {
        allowedActions: ["startReplay with sourceBranchId"],
      });
    }
  }
  const sourceLineage = branchLineage(view, sourceBranch);
  const targetIndex = sourceLineage.findIndex((node) => node.nodeId === targetNode.nodeId);
  if (targetIndex < 0) {
    throw new RuntimeError("UNKNOWN_NODE", "目标节点不在源分支父链上", {
      nodeId: targetNode.nodeId,
      branchId: sourceBranch.branchId,
    });
  }
  const pathToTarget = sourceLineage.slice(0, targetIndex + 1);
  const startHour = options.startNode.hour;
  if (targetNode.hour <= startHour) {
    throw new RuntimeError("REPLAY_BLOCKED", "目标节点时刻不晚于分支起点，没有可重推轮次", {
      startHour,
      targetHour: targetNode.hour,
      allowedActions: ["cancelReplay"],
    });
  }
  const steps: ReplayStepRecord[] = [];
  const sourceCorrections: ReplayPlan["sourceCorrections"] = [];
  let expectedOpeningHour = startHour;
  for (const node of pathToTarget) {
    if (node.hour <= startHour) continue;
    if (node.hour > targetNode.hour) break;
    if (node.kind === "correction") {
      sourceCorrections.push({
        nodeId: node.nodeId,
        hour: node.hour,
        ...(node.correction?.correctionId ? { correctionId: node.correction.correctionId } : {}),
        ...(node.correction?.reason ? { reason: node.correction.reason } : {}),
        applied: false,
      });
      continue;
    }
    if (node.kind !== "round") continue;
    let history: RoundHistoryFile | undefined;
    const gaps: ReplayPlanGap[] = [];
    if (!node.historyRef) {
      gaps.push({
        code: "SOURCE_HISTORY_INVALID",
        message: "源轮节点缺少历史引用",
        blocking: true,
      });
    } else {
      try {
        history = parseRoundHistory(saveDir, node.historyRef);
      } catch {
        gaps.push({
          code: "SOURCE_HISTORY_INVALID",
          message: "源轮历史缺失或摘要无效",
          blocking: true,
        });
      }
    }
    if (!history) {
      const step: ReplayStepRecord = {
        stepIndex: steps.length,
        sourceNodeId: node.nodeId,
        sourceHistoryDigest: node.sourceHistoryDigest ?? "",
        openingHour: expectedOpeningHour,
        closingHour: node.hour,
        sourceOrdersDigest: "",
        orderItems: [],
        rulePath: "traditional",
        recon: {
          required: false,
          hasFrozenReconInput: false,
          hasReconRefereeInput: false,
        },
        gaps,
        status: "pending",
      };
      steps.push(step);
      expectedOpeningHour = node.hour;
      continue;
    }
    const built = stepGapsForHistory(
      history,
      node,
      expectedOpeningHour,
      options.startState,
    );
    const step: ReplayStepRecord = {
      ...built.step,
      stepIndex: steps.length,
      status: "pending",
    };
    for (const correction of sourceCorrections) {
      if (correction.hour <= step.openingHour) {
        step.gaps.push({
          code: "SOURCE_CORRECTION_NOT_APPLIED",
          message: `源线 H+${correction.hour} 同刻更正未自动应用，需复核`,
          blocking: false,
          details: { correctionNodeId: correction.nodeId },
        });
      }
    }
    steps.push(step);
    expectedOpeningHour = history.closingHour;
  }
  if (steps.length === 0) {
    throw new RuntimeError("REPLAY_BLOCKED", "源线目标内没有可重推轮次", {
      startHour,
      targetHour: targetNode.hour,
      allowedActions: ["cancelReplay"],
    });
  }
  return {
    sourceBranch,
    sourceHeadNodeId: sourceBranch.headNodeId,
    targetNode,
    sourceNode: options.startNode,
    steps,
    sourceCorrections,
  };
}
