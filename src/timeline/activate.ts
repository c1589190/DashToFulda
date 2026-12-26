import { join } from "node:path";
import { loadPublishedCampaign, readCurrentPointer } from "../storage/campaign-store.js";
import { r2CampaignRules } from "../simulation/r2-campaign-rules.js";
import { loadCombatManifest } from "../storage/combat-resources.js";
import { verifyFrozenOrders } from "../orders/index.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import { canonicalJson, digestOf } from "../storage/digest.js";
import { writeJsonAtomic } from "../storage/io.js";
import { verifySignature } from "../simulation/signing.js";
import type { TrialResult } from "../simulation/types.js";
import type { RoundHistoryFile, CurrentPointer } from "../storage/types.js";
import { RuntimeError } from "../runtime/errors.js";
import { WorkStore } from "../runtime/store.js";
import {
  acquireFileLock,
  releaseFileLock,
} from "../storage/lock.js";
import {
  activeReplayForBranch,
  branchLineage,
  nodeStateForView,
  readTimelineView,
  writeBranchRecord,
  type TimelineView,
} from "./store.js";
import { FORMAL_LOCK } from "./paths.js";
import { runTimelineWrite, requestDigestFor, type TimelineActor, type TimelineDeps } from "./op-runner.js";
import { fullDiffForNodes } from "./compare.js";
import type {
  ActivateInput,
  ActivationResult,
  TimelineBranchRecord,
  TimelineNodeRecord,
} from "./types.js";

interface VerifiedTargetChain {
  lineage: TimelineNodeRecord[];
  historyPaths: string[];
  lastHistory: RoundHistoryFile;
  reportIds: string[];
}

function signerAuthorized(
  campaign: NonNullable<ReturnType<WorkStore["readCampaign"]>>,
  signerId: string,
): boolean {
  if (!signerId || signerId === "gm-synthetic") return false;
  const participant = campaign.participants[signerId];
  if (!participant || participant.status !== "active") return false;
  return campaign.appointments.some(
    (item) =>
      item.participantId === signerId &&
      item.status === "active" &&
      (item.role === "host" || item.role === "gm"),
  );
}

export function verifyHistorySignature(history: RoundHistoryFile): void {
  if (
    history.signature.trialId !== history.trialId ||
    history.signature.campaignId !== history.campaignId ||
    history.signature.openingHour !== history.openingHour ||
    history.signature.digest !== history.digest
  ) {
    throw new RuntimeError("TARGET_INCOMPLETE", "目标链轮次签署范围不一致", {
      reason: "SIGNATURE_SCOPE_MISMATCH",
    });
  }
  const result = {
    trialId: history.trialId,
    campaignId: history.campaignId,
    openingHour: history.openingHour,
    closingHour: history.closingHour,
    window: { startHour: history.openingHour, endHour: history.closingHour },
    openingDigest: history.openingDigest,
    ordersDigest: history.ordersDigest,
    refereeDigest: history.refereeDigest,
    ...(history.reconDigest ? { reconDigest: history.reconDigest } : {}),
    phases: history.phases,
    candidateState: history.stateAfter,
    ...(history.combatAdjudication ? { combatAdjudication: history.combatAdjudication } : {}),
    events: history.events,
    ...(history.rulesVersion ? { rulesVersion: history.rulesVersion } : {}),
    ...(history.rulesDigest ? { rulesDigest: history.rulesDigest } : {}),
    ...(history.r1 ? { r1: history.r1 } : {}),
    ...(history.r2 ? { r2: history.r2 } : {}),
  } as unknown as TrialResult;
  try {
    verifySignature(result, history.signature);
  } catch {
    throw new RuntimeError("TARGET_INCOMPLETE", "目标链轮次签署摘要无效", {
      reason: "SIGNATURE_INVALID",
      nodeHour: history.closingHour,
    });
  }
}

function verifyTargetChain(
  deps: TimelineDeps,
  view: TimelineView,
  branch: TimelineBranchRecord,
): VerifiedTargetChain {
  const campaign = new WorkStore(deps.saveDir).readCampaign();
  if (!campaign) {
    throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  }
  const lineage = branchLineage(view, branch);
  if (lineage.length === 0 || lineage[0]!.kind !== "opening") {
    throw new RuntimeError("TARGET_INCOMPLETE", "目标分支父链缺少开局节点", {
      branchId: branch.branchId,
    });
  }
  const combatRules = loadPublishedCampaign(deps.saveDir, { log: false }).state.combatRules;
  if (combatRules) {
    const manifest = loadCombatManifest(deps.saveDir, combatRules);
    if (combatRules.version === "R2" && !r2CampaignRules.safeParse(manifest.rules.r2Campaign).success) {
      throw new RuntimeError("RULES_NOT_READY", "仅允许显式就绪的 R2 合成战局切线");
    }
  }
  const rulesBinding = digestOf(combatRules ?? null);
  const historyPaths: string[] = [];
  const reportIds = new Set<string>();
  let lastHistory: RoundHistoryFile | undefined;
  let replayRounds = 0;
  for (let index = 0; index < lineage.length; index += 1) {
    const node = lineage[index]!;
    if (node.campaignId !== view.campaignId) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链包含跨战局节点", {
        nodeId: node.nodeId,
      });
    }
    let state;
    try {
      state = nodeStateForView(deps.saveDir, view, node);
    } catch (error) {
      if (error instanceof RuntimeError) {
        throw new RuntimeError("TARGET_INCOMPLETE", "目标链节点状态缺失或摘要不一致", {
          nodeId: node.nodeId,
          hour: node.hour,
          cause: error.code,
          ...(error.details ?? {}),
        });
      }
      throw error;
    }
    if (digestOf(state.combatRules ?? null) !== rulesBinding) {
      throw new RuntimeError("RULES_DIGEST_MISMATCH", "正式切线不能变更开局规则清单");
    }
    if (state.hour !== node.hour) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链节点时钟与状态不一致", {
        nodeId: node.nodeId,
      });
    }
    const parent = index > 0 ? lineage[index - 1]! : undefined;
    if (node.kind === "opening") {
      if (index !== 0 || node.parentId !== null) {
        throw new RuntimeError("TARGET_INCOMPLETE", "开局节点父链无效", {
          nodeId: node.nodeId,
        });
      }
      continue;
    }
    if (!parent) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链节点缺少父节点", {
        nodeId: node.nodeId,
      });
    }
    if (node.kind === "correction") {
      if (parent.hour !== node.hour) {
        throw new RuntimeError("TARGET_INCOMPLETE", "同刻更正节点父时刻不一致", {
          nodeId: node.nodeId,
        });
      }
      const correction = node.correction;
      if (
        !correction ||
        !Array.isArray(correction.changes) ||
        correction.changes.length === 0 ||
        !correction.reason ||
        !correction.operator ||
        correction.effectiveHour !== node.hour
      ) {
        throw new RuntimeError("TARGET_INCOMPLETE", "目标链更正节点缺少审计记录", {
          nodeId: node.nodeId,
        });
      }
      continue;
    }
    if (node.kind !== "round") {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链包含未知节点类型", {
        nodeId: node.nodeId,
      });
    }
    if (!node.historyRef) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链轮次缺少历史文件", {
        nodeId: node.nodeId,
      });
    }
    let history: RoundHistoryFile;
    try {
      history = parseRoundHistory(deps.saveDir, node.historyRef);
    } catch (error) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链轮次历史缺失或摘要无效", {
        nodeId: node.nodeId,
        historyPath: node.historyRef,
        cause: error instanceof Error ? error.message : "INVALID_HISTORY",
      });
    }
    if (
      history.campaignId !== view.campaignId ||
      history.openingHour !== parent.hour ||
      history.closingHour !== node.hour ||
      history.openingDigest !== parent.stateDigest ||
      history.stateAfter && digestOf(history.stateAfter) !== node.stateDigest
    ) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链期初与父节点状态不一致", {
        nodeId: node.nodeId,
        parentNodeId: parent.nodeId,
      });
    }
    try {
      verifyFrozenOrders(history.frozenOrders);
    } catch {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链冻结原令摘要无效", {
        nodeId: node.nodeId,
      });
    }
    if (
      history.frozenOrders.digest !== history.ordersDigest ||
      history.frozenOrders.turn !== history.openingHour ||
      history.frozenOrders.campaignId !== history.campaignId
    ) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链冻结原令绑定不一致", {
        nodeId: node.nodeId,
      });
    }
    verifyHistorySignature(history);
    if (!signerAuthorized(campaign, history.signature.signerId)) {
      throw new RuntimeError("TARGET_INCOMPLETE", "目标链签署人当前授权无效", {
        nodeId: node.nodeId,
        signerId: history.signature.signerId,
        reason: "SIGNER_NOT_AUTHORIZED",
      });
    }
    if (history.refereeInput.r2Replay?.distanceModel) {
      throw new RuntimeError('RULES_DIGEST_MISMATCH','距离规则对照分支仅供复盘，不能切为正式线');
    }
    if (node.replayId) {
      const source = node.sourceRoundId && view.nodes.get(node.sourceRoundId);
      let original: RoundHistoryFile;
      try {
        if (!source || !source.historyRef || source.nodeId === node.nodeId) throw Error();
        original = parseRoundHistory(deps.saveDir, source.historyRef);
        verifyFrozenOrders(original.frozenOrders);
      } catch {
        throw new RuntimeError('TARGET_INCOMPLETE', '重推对应的原轮记录缺失或无效', { nodeId: node.nodeId });
      }
      // 新侦察发布会改变外层绑定；只允许绑定不同，逐席决定必须相同。
      if (original.campaignId !== history.campaignId || original.openingHour !== history.openingHour ||
          original.closingHour !== history.closingHour || original.digest !== node.sourceHistoryDigest ||
          original.ordersDigest !== node.sourceOrdersDigest || original.frozenOrders.digest !== original.ordersDigest ||
          canonicalJson(original.frozenOrders.decisions) !== canonicalJson(history.frozenOrders.decisions)) {
        throw new RuntimeError('TARGET_INCOMPLETE', '重推与来源轮次或原令不一致', { nodeId: node.nodeId });
      }
      if (history.signature.digest === original.signature.digest && history.signature.signedAt === original.signature.signedAt) {
        throw new RuntimeError('TARGET_INCOMPLETE', '目标链轮次沿用了旧签署', {
          nodeId: node.nodeId, sourceNodeId: source.nodeId, reason: 'OLD_SIGNATURE_REUSED',
        });
      }
    }
    historyPaths.push(node.historyRef);
    for (const report of history.r1?.reports ?? []) reportIds.add(report.reportId);
    lastHistory = history;
    if (node.replayId) replayRounds += 1;
  }
  if (!lastHistory || replayRounds === 0 || lineage.at(-1)?.kind !== 'round') {
    throw new RuntimeError("TARGET_INCOMPLETE", "目标分支尚未完成可审签的重推轮次", {
      branchId: branch.branchId,
      allowedActions: ["startReplay", "resumeReplay", "cancelReplay"],
    });
  }
  return { lineage, historyPaths, lastHistory, reportIds: [...reportIds].sort() };
}

function checkFormalActiveRound(deps: TimelineDeps): void {
  const store = new WorkStore(deps.saveDir);
  for (const hour of store.listRoundHours()) {
    const round = store.readRound(hour);
    if (!round) continue;
    if (round.phase !== "published" || !round.published) {
      throw new RuntimeError("ACTIVE_CANDIDATES", "正式线存在未发布的活动回合或候选", {
        openingHour: round.openingHour,
        phase: round.phase,
        allowedActions: ["finishFormalRound", "refresh"],
      });
    }
  }
}

function formalReportDeliveryCount(deps: TimelineDeps): number {
  const store = new WorkStore(deps.saveDir);
  let count = 0;
  for (const hour of store.listRoundHours()) {
    const round = store.readRound(hour);
    count += round?.reportDeliveries.length ?? 0;
  }
  return count;
}

export function activateBranch(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: ActivateInput,
): ActivationResult {
  return runTimelineWrite(deps, actor, "timeline_activate", input, (initialView) => {
    void initialView;
    if (
      !input.branchId ||
      !input.nodeId ||
      !input.approval ||
      typeof input.approval.reason !== "string" ||
      !input.approval.reason.trim() ||
      typeof input.approval.comparisonDigest !== "string" ||
      !input.approval.comparisonDigest.trim()
    ) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "切换正式线需要目标分支、节点与审核依据");
    }
    const requestDigest = requestDigestFor("timeline_activate", input);
    const lock = acquireFileLock(join(deps.saveDir, FORMAL_LOCK));
    if (!lock) {
      throw new RuntimeError("ACTIVATION_CONFLICT", "正式线正在写入或切换，请稍后重试", {
        allowedActions: ["retry"],
      });
    }
    try {
      const pointerBefore = readCurrentPointer(deps.saveDir);
      if (pointerBefore.lastActivation?.operationId === input.operationId) {
        if (pointerBefore.lastActivation.requestDigest === requestDigest) {
          return structuredClone(pointerBefore.lastActivation.result) as ActivationResult;
        }
        throw new RuntimeError("OPERATION_CONFLICT", "操作编号已用于不同的切换请求");
      }
      const view = readTimelineView(deps.saveDir);
      if (!view.upgraded) {
        throw new RuntimeError("TIMELINE_NOT_UPGRADED", "旧档须先显式升级为时间线格式");
      }
      if (input.campaignId !== undefined && input.campaignId !== view.campaignId) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "战局编号与当前存档不一致");
      }
      const branch = view.branches.get(input.branchId);
      if (!branch) {
        throw new RuntimeError("UNKNOWN_BRANCH", "目标分支不存在", {
          branchId: input.branchId,
        });
      }
      const target = view.nodes.get(input.nodeId);
      if (!target) {
        throw new RuntimeError("UNKNOWN_NODE", "目标节点不存在", {
          nodeId: input.nodeId,
        });
      }
      if (branch.branchId === view.formalBranchId && view.formalNodeId === target.nodeId) {
        throw new RuntimeError("ALREADY_FORMAL_LINE", "所选分支已是正式线", {
          formalBranchId: view.formalBranchId,
          formalNodeId: view.formalNodeId,
          allowedActions: ["getReplay", "compare"],
        });
      }
      if (branch.branchId === view.formalBranchId) {
        throw new RuntimeError("ALREADY_FORMAL_LINE", "不能直接切换为当前正式分支的另一节点", {
          formalBranchId: view.formalBranchId,
          formalNodeId: view.formalNodeId,
        });
      }
      if (branch.headNodeId !== target.nodeId) {
        throw new RuntimeError("VERSION_CONFLICT", "目标分支头已改变", {
          conflict: "target_branch_head",
          branchId: branch.branchId,
          expectedHeadNodeId: target.nodeId,
          currentHeadNodeId: branch.headNodeId,
          currentVersion: branch.revision,
          allowedActions: ["getReplay", "refresh"],
        });
      }
      if (
        input.expectedTargetRevision !== undefined &&
        input.expectedTargetRevision !== branch.revision
      ) {
        throw new RuntimeError("VERSION_CONFLICT", "目标分支版本已改变", {
          conflict: "target_branch_revision",
          branchId: branch.branchId,
          expectedVersion: input.expectedTargetRevision,
          currentVersion: branch.revision,
          allowedActions: ["getReplay", "refresh"],
        });
      }
      if (
        input.expectedFormalHeadNodeId !== undefined &&
        input.expectedFormalHeadNodeId !== view.formalNodeId
      ) {
        throw new RuntimeError("VERSION_CONFLICT", "正式头已改变", {
          conflict: "formal_head",
          expectedHeadNodeId: input.expectedFormalHeadNodeId,
          currentFormalHeadNodeId: view.formalNodeId,
          allowedActions: ["compare", "refresh"],
        });
      }
      const formalRevision = view.pointer.formalRevision ?? view.formalBranch.revision;
      if (
        input.expectedFormalRevision !== undefined &&
        input.expectedFormalRevision !== formalRevision
      ) {
        throw new RuntimeError("VERSION_CONFLICT", "正式版本已改变", {
          conflict: "formal_revision",
          expectedVersion: input.expectedFormalRevision,
          currentVersion: formalRevision,
          allowedActions: ["compare", "refresh"],
        });
      }
      const activeReplay = activeReplayForBranch(deps.saveDir, branch.branchId);
      if (activeReplay) {
        throw new RuntimeError("ACTIVE_CANDIDATES", "目标分支仍有未完成的重推任务", {
          activeReplayId: activeReplay.replayId,
          status: activeReplay.status,
          allowedActions: ["getReplay", "resumeReplay", "cancelReplay"],
        });
      }
      checkFormalActiveRound(deps);
      const chain = verifyTargetChain(deps, view, branch);
      const diff = fullDiffForNodes(
        deps.saveDir,
        view,
        view.formalNodeId,
        target.nodeId,
      );
      if (input.approval.comparisonDigest !== diff.comparisonDigest) {
        throw new RuntimeError("STALE_APPROVAL", "对比结果已过期，请重新比较并确认", {
          expectedComparisonDigest: input.approval.comparisonDigest,
          currentComparisonDigest: diff.comparisonDigest,
          currentFormalHeadNodeId: view.formalNodeId,
          targetNodeId: target.nodeId,
          allowedActions: ["compare", "refresh"],
        });
      }
      const oldFormal = view.formalBranch;
      const oldLineage = branchLineage(view, oldFormal);
      const oldReportIds = new Set<string>(chain.reportIds);
      for (const node of oldLineage) {
        if (!node.historyRef) continue;
        try {
          const history = parseRoundHistory(deps.saveDir, node.historyRef);
          for (const report of history.r1?.reports ?? []) oldReportIds.add(report.reportId);
        } catch {
          // 目标链校验已保证目标；旧线只用于标记受影响战报。
        }
      }
      for (const item of diff.items) {
        for (const reportId of item.affectedReports ?? []) oldReportIds.add(reportId);
      }
      const reportDeliveryCount = formalReportDeliveryCount(deps);
      const now = deps.now();
      const result: ActivationResult = {
        status: "activated",
        operationId: input.operationId,
        campaignId: view.campaignId,
        formalBranchId: branch.branchId,
        formalNodeId: target.nodeId,
        previousFormalBranchId: oldFormal.branchId,
        previousFormalNodeId: view.formalNodeId,
        hour: target.hour,
        stateDigest: target.stateDigest,
        branchRevision: branch.revision,
        formalRevision: branch.revision,
        comparisonDigest: diff.comparisonDigest,
        activatedAt: now,
        staleProjections: {
          oldBranchId: oldFormal.branchId,
          oldHeadNodeId: view.formalNodeId,
          affectedReportIds: [...oldReportIds].sort(),
          reportDeliveryCount,
          invalidated: true,
        },
        counts: {
          historyRecords: chain.historyPaths.length,
          affectedReports: oldReportIds.size,
        },
      };
      const lastHistory = chain.lastHistory;
      const newPointer: CurrentPointer = {
        schemaVersion: 2,
        formatVersion: 1,
        campaignId: view.campaignId,
        hour: target.hour,
        statePath: target.stateRef,
        historyPaths: chain.historyPaths,
        lastCommit: {
          digest: lastHistory.digest,
          openingHour: lastHistory.openingHour,
          closingHour: lastHistory.closingHour,
          trialId: lastHistory.trialId,
          committedAt: lastHistory.committedAt,
        },
        formalBranchId: branch.branchId,
        formalNodeId: target.nodeId,
        formalRevision: branch.revision,
        activeWorkspace: branch.workspaceDir,
        lastActivation: {
          operationId: input.operationId,
          requestDigest,
          result,
        },
      };
      // 先持久化所有依赖（已在分支工作区与节点文件），最后原子替换唯一正式入口。
      writeJsonAtomic(join(deps.saveDir, "current.json"), newPointer);
      if (oldFormal.branchId !== branch.branchId) {
        writeBranchRecord(deps.saveDir, {
          ...oldFormal,
          supersededAt: now,
          supersededByNodeId: target.nodeId,
          updatedAt: now,
        });
      }
      deps.faultInjector?.("activate-after-pointer-swap");
      return result;
    } finally {
      releaseFileLock(lock);
    }
  });
}
