import { performance } from "node:perf_hooks";
import { RuntimeError, toRuntimeError } from "../runtime/errors.js";
import { readCurrentPointer } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { withFileLock } from "../storage/lock.js";
import {
  assertSafeId,
  TIMELINE_LOCK,
} from "./paths.js";
import {
  activeReplayForBranch,
  buildBranchSummary,
  buildNodeSummary,
  branchContainsNode,
  branchLineage,
  listBranchesWithReplays,
  nodeBranchIds,
  nodeStateForView,
  readTimelineReceipt,
  readTimelineView,
  requireUpgraded,
  writeBranchRecord,
  writeTimelineReceipt,
  type TimelineView,
} from "./store.js";
import { runTimelineWrite, requestDigestFor, type TimelineActor, type TimelineDeps } from "./op-runner.js";
import { upgradeLegacyToTimeline } from "./upgrade.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import {
  buildPreviewResult,
  evaluateCorrection,
} from "./correction.js";
import { writeTimelineStateSnapshot } from "./state.js";
import { writeNodeRecord, mutateBranchRecord } from "./store.js";
import { digestOf as digest } from "../storage/digest.js";
import { comparePaginated } from "./compare.js";
import type {
  ApplyCorrectionInput,
  ApplyCorrectionResult,
  BranchSummary,
  CompareInput,
  CompareResult,
  CorrectionPreviewResult,
  ForkInput,
  ForkResult,
  GetNodeInput,
  GetNodeResult,
  ListNodesInput,
  ListNodesResult,
  PreviewCorrectionInput,
  TimelineBranchRecord,
  TimelineNodeRecord,
  UpgradeTimelineInput,
  UpgradeTimelineResult,
} from "./types.js";

function checkCampaign(view: TimelineView, campaignId?: string): void {
  if (campaignId !== undefined && campaignId !== view.campaignId) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "战局编号与当前存档不一致", {
      campaignId,
      currentCampaignId: view.campaignId,
    });
  }
}

function activeReplayIds(deps: TimelineDeps): Map<string, string> {
  const map = new Map<string, string>();
  for (const replay of listBranchesWithReplays(deps.saveDir)) {
    if (replay.status === "running" || replay.status === "paused") {
      if (!map.has(replay.targetBranchId)) map.set(replay.targetBranchId, replay.replayId);
    }
  }
  return map;
}

function upgradeTimelineOperation(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: UpgradeTimelineInput,
): UpgradeTimelineResult {
  const started = performance.now();
  const operationId = assertSafeId(input.operationId, "操作编号");
  const requestDigest = requestDigestFor("timeline_upgrade", input);
  try {
    return withFileLock(
      `${deps.saveDir}/${TIMELINE_LOCK}`,
      () => {
        throw new RuntimeError("VERSION_CONFLICT", "时间线正在写入，请刷新后重试");
      },
      () => {
        const pointer = readCurrentPointer(deps.saveDir);
        if (input.campaignId !== undefined && input.campaignId !== pointer.campaignId) {
          throw new RuntimeError("INVALID_RUNTIME_INPUT", "战局编号与当前存档不一致");
        }
        if (pointer.schemaVersion === 2) {
          const receipt = readTimelineReceipt<UpgradeTimelineResult>(deps.saveDir, operationId);
          if (receipt) {
            if (
              receipt.method !== "timeline_upgrade" ||
              receipt.actorParticipantId !== actor.participantId ||
              receipt.requestDigest !== requestDigest
            ) {
              throw new RuntimeError("OPERATION_CONFLICT", "操作编号已用于不同的时间线请求");
            }
            return structuredClone(receipt.result);
          }
          const view = readTimelineView(deps.saveDir);
          const result: UpgradeTimelineResult = {
            status: "duplicate",
            operationId,
            campaignId: view.campaignId,
            format: "timeline-v1",
            ...(view.meta?.legacyBackupPath ? { backupPath: view.meta.legacyBackupPath } : {}),
            formalBranchId: view.formalBranchId,
            formalNodeId: view.formalNodeId,
            nodeCount: view.nodes.size,
            branchCount: view.branches.size,
            counts: { nodes: view.nodes.size, branches: view.branches.size },
          };
          writeTimelineReceipt(deps.saveDir, {
            operationId,
            method: "timeline_upgrade",
            actorParticipantId: actor.participantId,
            campaignId: view.campaignId,
            requestDigest,
            createdAt: deps.now(),
            result,
          });
          deps.logger?.info("timeline.timeline_upgrade", {
            operation: "timeline",
            result: "duplicate",
            campaignId: view.campaignId,
            branchId: view.formalBranchId,
            nodeId: view.formalNodeId,
            gameHour: view.pointer.hour,
            durationMs: performance.now() - started,
            counts: { nodes: view.nodes.size, branches: view.branches.size },
          });
          return result;
        }
        const result = upgradeLegacyToTimeline({
          saveDir: deps.saveDir,
          operationId,
          actorParticipantId: actor.participantId,
          requestDigest,
          now: deps.now(),
          ...(deps.faultInjector ? { faultInjector: deps.faultInjector } : {}),
        });
        deps.logger?.info("timeline.timeline_upgrade", {
          operation: "timeline",
          result: result.status === "upgraded" ? "ok" : "duplicate",
          campaignId: result.campaignId,
          branchId: result.formalBranchId,
          nodeId: result.formalNodeId,
          gameHour: readCurrentPointer(deps.saveDir).hour,
          durationMs: performance.now() - started,
          counts: { nodes: result.nodeCount, branches: result.branchCount },
        });
        return result;
      },
    );
  } catch (error) {
    const runtime = toRuntimeError(error, "TIMELINE_STORAGE_ERROR");
    deps.logger?.warn("timeline.timeline_upgrade", {
      operation: "timeline",
      result: "rejected",
      durationMs: performance.now() - started,
      errorCode: runtime.code,
      counts: { officialStateChanged: false },
    });
    throw runtime;
  }
}

export function upgradeTimeline(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: UpgradeTimelineInput,
): UpgradeTimelineResult {
  return upgradeTimelineOperation(deps, actor, input);
}

export function listNodes(
  deps: TimelineDeps,
  input: ListNodesInput = {},
): ListNodesResult {
  const view = readTimelineView(deps.saveDir,'project');
  checkCampaign(view, input.campaignId);
  const limit = input.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "分页大小须为 1–200 的整数");
  }
  let selectedBranch: TimelineBranchRecord | undefined;
  if (input.branchId !== undefined) {
    assertSafeId(input.branchId, "分支编号");
    selectedBranch = view.branches.get(input.branchId);
    if (!selectedBranch) {
      throw new RuntimeError("UNKNOWN_BRANCH", "分支不存在", { branchId: input.branchId });
    }
  }
  if (input.kind !== undefined && !["opening", "round", "correction"].includes(input.kind)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "节点类型无效");
  }
  const membership = nodeBranchIds(view);
  const activeReplays = activeReplayIds(deps);
  const branches = [...view.branches.values()]
    .sort((a, b) => Number(b.branchId === view.formalBranchId) - Number(a.branchId === view.formalBranchId) || a.createdAt.localeCompare(b.createdAt))
    .map((branch) =>
      buildBranchSummary(deps.saveDir, view, branch, {
        ...(activeReplays.get(branch.branchId)
          ? { activeReplayId: activeReplays.get(branch.branchId)! }
          : {}),
      }),
    );
  let nodes = selectedBranch
    ? branchLineage(view, selectedBranch)
    : [...view.nodes.values()].sort((a, b) => {
        if (a.hour !== b.hour) return a.hour - b.hour;
        const order = { opening: 0, round: 1, correction: 2 } as const;
        if (order[a.kind] !== order[b.kind]) return order[a.kind] - order[b.kind];
        return a.createdAt.localeCompare(b.createdAt) || a.nodeId.localeCompare(b.nodeId);
      });
  if (input.kind) nodes = nodes.filter((node) => node.kind === input.kind);
  let start = 0;
  if (input.cursor !== undefined) {
    assertSafeId(input.cursor, "分页游标");
    const index = nodes.findIndex((node) => node.nodeId === input.cursor);
    if (index < 0) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "分页游标不存在", {
        cursor: input.cursor,
      });
    }
    start = index + 1;
  }
  const pageNodes = nodes.slice(start, start + limit);
  const hasMore = start + pageNodes.length < nodes.length;
  const summaries = pageNodes.map((node) =>
    buildNodeSummary(deps.saveDir, view, node, { branchIds: membership }),
  );
  const formalSummary = buildBranchSummary(deps.saveDir, view, view.formalBranch, {
    ...(activeReplays.get(view.formalBranchId)
      ? { activeReplayId: activeReplays.get(view.formalBranchId)! }
      : {}),
  });
  return {
    campaignId: view.campaignId,
    storageFormat: view.upgraded ? "timeline-v1" : "legacy-v1",
    upgradeRequired: !view.upgraded,
    formal: {
      branchId: view.formalBranchId,
      headNodeId: view.formalNodeId,
      hour: formalSummary.headHour,
      revision: formalSummary.revision,
    },
    branches,
    nodes: summaries,
    page: {
      limit,
      ...(hasMore ? { nextCursor: pageNodes[pageNodes.length - 1]!.nodeId } : {}),
      hasMore,
      total: nodes.length,
    },
    counts: {
      branches: view.branches.size,
      nodes: view.nodes.size,
      formalBranches: 1,
    },
  };
}

export function getNode(
  deps: TimelineDeps,
  input: GetNodeInput,
): GetNodeResult {
  const nodeId = assertSafeId(input.nodeId, "节点编号");
  const view = readTimelineView(deps.saveDir,'project');
  const node = view.nodes.get(nodeId);
  if (!node) {
    throw new RuntimeError("UNKNOWN_NODE", "节点不存在", { nodeId });
  }
  const membership = nodeBranchIds(view);
  const activeReplays = activeReplayIds(deps);
  const branches = [...view.branches.values()]
    .filter((branch) => branchContainsNode(view, branch, nodeId))
    .map((branch) =>
      buildBranchSummary(deps.saveDir, view, branch, {
        ...(activeReplays.get(branch.branchId)
          ? { activeReplayId: activeReplays.get(branch.branchId)! }
          : {}),
      }),
    );
  let history: GetNodeResult["history"];
  if (node.historyRef) {
    const parsed = parseRoundHistory(deps.saveDir, node.historyRef);
    history = {
      trialId: parsed.trialId,
      openingHour: parsed.openingHour,
      closingHour: parsed.closingHour,
      ordersDigest: parsed.ordersDigest,
      refereeDigest: parsed.refereeDigest,
      ...(parsed.reconDigest ? { reconDigest: parsed.reconDigest } : {}),
      ...(parsed.rulesVersion ? { rulesVersion: parsed.rulesVersion } : {}),
      ...(parsed.rulesDigest ? { rulesDigest: parsed.rulesDigest } : {}),
      eventCount: parsed.events.length,
      ...(input.includeR2Review && parsed.r2 ? { r2Review: parsed.r2 } : {}),
      reportIds: (parsed.r1?.reports ?? []).map((report) => report.reportId),
    };
  }
  return {
    node: buildNodeSummary(deps.saveDir, view, node, { branchIds: membership }),
    branches,
    ...(input.includeState ? { state: nodeStateForView(deps.saveDir, view, node) } : {}),
    ...(history ? { history } : {}),
    counts: {
      branches: branches.length,
      correctionChanges: node.correction?.changes.length ?? 0,
    },
  };
}

export function forkBranch(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: ForkInput,
): ForkResult {
  return runTimelineWrite(deps, actor, "timeline_fork", input, (view) => {
    checkCampaign(view, input.campaignId);
    let sourceBranch: TimelineBranchRecord;
    let sourceNodeId: string;
    if (input.sourceBranchId !== undefined) {
      assertSafeId(input.sourceBranchId, "源分支编号");
      const branch = view.branches.get(input.sourceBranchId);
      if (!branch) {
        throw new RuntimeError("UNKNOWN_BRANCH", "源分支不存在", {
          branchId: input.sourceBranchId,
        });
      }
      sourceBranch = branch;
      sourceNodeId = input.sourceNodeId ?? branch.headNodeId;
      assertSafeId(sourceNodeId, "源节点编号");
      if (!branchContainsNode(view, branch, sourceNodeId)) {
        throw new RuntimeError("UNKNOWN_NODE", "源节点不属于指定分支", {
          nodeId: sourceNodeId,
          branchId: branch.branchId,
        });
      }
    } else {
      if (!input.sourceNodeId) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "开分支需要源节点或源分支");
      }
      sourceNodeId = assertSafeId(input.sourceNodeId, "源节点编号");
      if (!view.nodes.has(sourceNodeId)) {
        throw new RuntimeError("UNKNOWN_NODE", "源节点不存在", { nodeId: sourceNodeId });
      }
      const candidates = [...view.branches.values()]
        .filter((branch) => branchContainsNode(view, branch, sourceNodeId))
        .sort(
          (a, b) =>
            Number(b.branchId === view.formalBranchId) -
              Number(a.branchId === view.formalBranchId) ||
            b.revision - a.revision,
        );
      if (candidates.length === 0) {
        throw new RuntimeError("UNKNOWN_NODE", "源节点不属于任何保留分支", {
          nodeId: sourceNodeId,
        });
      }
      sourceBranch = candidates[0]!;
    }
    if (input.expectedVersion !== undefined && input.expectedVersion !== sourceBranch.revision) {
      throw new RuntimeError("VERSION_CONFLICT", "源分支版本已改变", {
        conflict: "branch_revision",
        branchId: sourceBranch.branchId,
        expectedVersion: input.expectedVersion,
        currentVersion: sourceBranch.revision,
        allowedActions: ["refresh", "retry"],
      });
    }
    if (
      input.expectedHeadNodeId !== undefined &&
      input.expectedHeadNodeId !== sourceBranch.headNodeId
    ) {
      throw new RuntimeError("BRANCH_HEAD_CONFLICT", "源分支头已改变", {
        conflict: "branch_head",
        branchId: sourceBranch.branchId,
        expectedHeadNodeId: input.expectedHeadNodeId,
        currentHeadNodeId: sourceBranch.headNodeId,
      });
    }
    const branchId =
      input.branchId !== undefined
        ? assertSafeId(input.branchId, "分支编号")
        : `branch-${digestOf({ campaignId: view.campaignId, operationId: input.operationId }).slice(0, 16)}`;
    if (view.branches.has(branchId)) {
      throw new RuntimeError("VERSION_CONFLICT", "分支编号已存在", {
        conflict: "branch_exists",
        branchId,
      });
    }
    const now = deps.now();
    const branch: TimelineBranchRecord = {
      schemaVersion: 1,
      campaignId: view.campaignId,
      branchId,
      ...(input.name?.trim() ? { name: input.name.trim().slice(0, 80) } : {}),
      forkNodeId: sourceNodeId,
      headNodeId: sourceNodeId,
      revision: 1,
      workspaceDir: `branches/${branchId}`,
      sourceBranchId: sourceBranch.branchId,
      sourceHeadNodeId: sourceBranch.headNodeId,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.participantId,
    };
    writeBranchRecord(deps.saveDir, branch);
    const nextView = readTimelineView(deps.saveDir);
    const nextBranch = nextView.branches.get(branchId)!;
    const sourceNode = view.nodes.get(sourceNodeId)!;
    const membership = nodeBranchIds(nextView);
    return {
      branch: buildBranchSummary(deps.saveDir, nextView, nextBranch),
      sourceNode: buildNodeSummary(deps.saveDir, view, sourceNode, { branchIds: membership }),
      counts: {
        branches: nextView.branches.size,
        nodes: nextView.nodes.size,
      },
    };
  });
}

export function requireHostTimelineAccess(auth: { host: boolean; require(permission: "timeline.manage"): void }): void {
  auth.require("timeline.manage");
  if (!auth.host) {
    throw new RuntimeError("PERMISSION_DENIED", "当前身份无权访问主持分支资料");
  }
  void readTimelineReceipt;
}


export function previewTimelineCorrection(
  deps: TimelineDeps,
  input: PreviewCorrectionInput,
): CorrectionPreviewResult {
  const view = readTimelineView(deps.saveDir);
  requireUpgraded(view);
  checkCampaign(view, input.campaignId);
  const evaluation = evaluateCorrection(deps.saveDir, view, input);
  return buildPreviewResult(deps.saveDir, view, evaluation, input);
}

export function applyTimelineCorrection(
  deps: TimelineDeps,
  actor: TimelineActor,
  input: ApplyCorrectionInput,
): ApplyCorrectionResult {
  return runTimelineWrite(deps, actor, "timeline_apply_correction", input, (view) => {
    checkCampaign(view, input.campaignId);
    if (input.branchId && activeReplayForBranch(deps.saveDir, input.branchId)) {
      throw new RuntimeError('ACTIVE_CANDIDATES', '请先完成或取消分支重推，再提交更正');
    }
    const evaluation = evaluateCorrection(deps.saveDir, view, input);
    if (input.previewDigest !== undefined && input.previewDigest !== evaluation.previewDigest) {
      throw new RuntimeError("STALE_PREVIEW", "更正预览已过期，请重新预览并核对差异", {
        expectedPreviewDigest: input.previewDigest,
        currentPreviewDigest: evaluation.previewDigest,
        branchId: evaluation.branch.branchId,
        currentVersion: evaluation.branch.revision,
        currentHeadNodeId: evaluation.branch.headNodeId,
        allowedActions: ["previewCorrection", "refresh"],
      });
    }
    if (!evaluation.valid || !evaluation.correctedState) {
      throw new RuntimeError("CORRECTION_INVALID", "更正校验未通过，未写入任何变更", {
        issues: evaluation.issues,
        branchId: evaluation.branch.branchId,
        currentVersion: evaluation.branch.revision,
        allowedActions: ["previewCorrection"],
      });
    }
    const now = deps.now();
    const correctionId = `corr-${digest({
      campaignId: view.campaignId,
      branchId: evaluation.branch.branchId,
      operationId: input.operationId,
    }).slice(0, 16)}`;
    const nodeId = `node-${digest({
      campaignId: view.campaignId,
      kind: "correction",
      branchId: evaluation.branch.branchId,
      operationId: input.operationId,
      previewDigest: evaluation.previewDigest,
    }).slice(0, 16)}`;
    const correction = {
      correctionId,
      changes: evaluation.changes.map((change) => ({
        target: structuredClone(change.target),
        expectedValue: structuredClone(change.before),
        newValue: structuredClone(change.normalizedNew),
      })),
      reason: input.reason.trim().slice(0, 2000),
      operator: {
        participantId: actor.participantId,
        role: "host" as const,
        ...(actor.appointmentId ? { appointmentId: actor.appointmentId } : {}),
      },
      registeredAt: now,
      effectiveHour: evaluation.effectiveHour,
    };
    const snapshot = writeTimelineStateSnapshot(
      deps.saveDir,
      evaluation.correctedState,
      { workspaceDir: evaluation.branch.workspaceDir },
    );
    const node: TimelineNodeRecord = {
      schemaVersion: 1,
      campaignId: view.campaignId,
      nodeId,
      parentId: evaluation.sourceNode.nodeId,
      hour: evaluation.sourceNode.hour,
      kind: "correction",
      label: `H+${evaluation.sourceNode.hour} 修正`,
      stateRef: snapshot.stateRef,
      stateDigest: snapshot.stateDigest,
      correction,
      createdAt: now,
      createdBy: actor.participantId,
    };
    writeNodeRecord(deps.saveDir, node);
    mutateBranchRecord(
      deps.saveDir,
      evaluation.branch,
      (draft) => {
        draft.headNodeId = nodeId;
      },
      now,
    );
    const nextView = readTimelineView(deps.saveDir);
    const nextBranch = nextView.branches.get(evaluation.branch.branchId)!;
    const membership = nodeBranchIds(nextView);
    const preview = buildPreviewResult(deps.saveDir, view, evaluation, input);
    const counts = {
      changes: correction.changes.length,
      changedItems: preview.diff.items.length,
      branchVersion: nextBranch.revision,
    };
    return {
      branchId: nextBranch.branchId,
      branchVersion: nextBranch.revision,
      node: buildNodeSummary(deps.saveDir, nextView, node, { branchIds: membership }),
      correction,
      diff: preview.diff,
      counts,
    };
  });
}


export function compareTimelineNodes(
  deps: TimelineDeps,
  input: CompareInput,
): CompareResult {
  const view = readTimelineView(deps.saveDir);
  checkCampaign(view, input.campaignId);
  const fromNodeId = assertSafeId(input.fromNodeId, "起点节点编号");
  const toNodeId = assertSafeId(input.toNodeId, "终点节点编号");
  const limit = input.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "分页大小须为 1–200 的整数");
  }
  if (
    input.category !== undefined &&
    !["unit", "ledger", "facility", "event", "report", "state"].includes(input.category)
  ) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "比较类别无效");
  }
  for (const [label, value] of [
    ["objectType", input.objectType],
    ["objectId", input.objectId],
    ["field", input.field],
    ["cursor", input.cursor],
  ] as const) {
    if (
      value !== undefined &&
      (typeof value !== "string" ||
        !value.trim() ||
        value.length > 512 ||
        value.includes("/") ||
        value.includes("\\") ||
        value.includes(".."))
    ) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", `${label} 无效`);
    }
  }
  return comparePaginated(
    deps.saveDir,
    view,
    {
      ...input,
      fromNodeId,
      toNodeId,
    },
    limit,
    input.cursor,
  );
}
