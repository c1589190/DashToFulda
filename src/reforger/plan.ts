import { performance } from "node:perf_hooks";
import type { CampaignState } from "../model/campaign.js";
import type { FormationNode } from "../formations/model.js";
import { collectSubtreeNodes } from "../formations/subtree.js";
import { syncUnitProjection } from "../deployment/projection.js";
import { TrialError } from "../simulation/errors.js";
import { digestOf } from "../storage/digest.js";
import { allocateInteger } from "../mobilization/progress.js";
import { normalizeReforgerPlan } from "./normalize.js";
import { allocateQuotas } from "./quota.js";
import type { Logger } from "../logging/logger.js";
import type {
  ReforgerAirliftState,
  ReforgerDepotState,
  ReforgerPlan,
  ReforgerRecipientPlan,
  ReforgerRecipientState,
  ReforgerReconciliationRecord,
  ReforgerState,
} from "./types.js";

export interface ReforgerOptions {
  logger?: Logger;
  trialId?: string;
  phase?: string;
}

function activeQuantity(quantity: { status: string; value?: number } | undefined): number {
  if (!quantity) return 0;
  if (quantity.status !== "known" && quantity.status !== "estimated") return 0;
  const value = quantity.value ?? 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function requireIntegerQuantity(
  node: FormationNode,
  model: string,
  quantity: { status: string; value?: number },
): number {
  if (quantity.status !== "known" && quantity.status !== "estimated") {
    if ((quantity.value ?? 0) > 0) {
      throw new TrialError("NEEDS_RULING", "summary", `返德者换装来源含未知数量：${node.id}.${model}`, {
        missing: [`formation.nodes.${node.id}.direct.equipment.${model}`],
      });
    }
    return 0;
  }
  const value = quantity.value ?? 0;
  if (!Number.isInteger(value) || value < 0) {
    throw new TrialError("INVALID_RULING", "summary", `返德者换装来源数量不是非负整数：${node.id}.${model}`, {
      details: { nodeId: node.id, model, value },
    });
  }
  return value;
}

function readModelByNode(
  nodes: FormationNode[],
  model: string,
): { byNode: Record<string, number>; total: number } {
  const byNode: Record<string, number> = {};
  let total = 0;
  for (const node of nodes) {
    const quantity = node.direct.equipment?.[model];
    if (!quantity) continue;
    const value = requireIntegerQuantity(node, model, quantity);
    if (value > 0) {
      byNode[node.id] = value;
      total += value;
    }
  }
  return { byNode, total };
}

function removeEquipmentFromNodes(nodes: FormationNode[], model: string): void {
  for (const node of nodes) {
    const equipment = node.direct.equipment;
    if (!equipment || !(model in equipment)) continue;
    delete equipment[model];
    if (Object.keys(equipment).length === 0) node.direct.equipment = {};
  }
}

function addEquipmentToNode(node: FormationNode, model: string, amount: number, basis: string): void {
  if (amount <= 0) return;
  node.direct.equipment = node.direct.equipment ?? {};
  const existing = node.direct.equipment[model];
  if (existing && (existing.status === "known" || existing.status === "estimated")) {
    existing.value = (existing.value ?? 0) + amount;
    return;
  }
  node.direct.equipment[model] = {
    status: "estimated",
    value: amount,
    basis,
  };
}

function validateRecipientTree(state: CampaignState, recipient: ReforgerRecipientPlan): void {
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
  if (!nodes.has(recipient.nodeId)) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者受领单位 ${recipient.unitId} 引用未知编制节点 ${recipient.nodeId}`, {
      missing: [`recipients.${recipient.unitId}.nodeId`],
    });
  }
  if (!nodes.has(recipient.targetNodeId)) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者受领单位 ${recipient.unitId} 引用未知接收节点 ${recipient.targetNodeId}`, {
      missing: [`recipients.${recipient.unitId}.targetNodeId`],
    });
  }
  const subtree = new Set(collectSubtreeNodes(state.formations, recipient.nodeId).map((node) => node.id));
  if (!subtree.has(recipient.targetNodeId)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${recipient.unitId} 的接收节点不在其编制子树内`);
  }
}

function checkMobilizationConflicts(state: CampaignState, plan: ReforgerPlan): void {
  const mobilization = state.mobilization;
  if (!mobilization) return;
  const subtree = new Map<string, Set<string>>();
  const scopeOf = (nodeId: string): Set<string> => {
    const cached = subtree.get(nodeId);
    if (cached) return cached;
    const set = new Set(collectSubtreeNodes(state.formations, nodeId).map((node) => node.id));
    subtree.set(nodeId, set);
    return set;
  };
  for (const mobilizationPlan of mobilization.plans) {
    if (mobilizationPlan.approval !== "approved") continue;
    const planNodes = scopeOf(mobilizationPlan.nodeId);
    for (const recipient of plan.recipients) {
      const targetNodes = scopeOf(recipient.nodeId);
      const overlaps = [...planNodes].some((id) => targetNodes.has(id));
      if (!overlaps) continue;
      const targetModels = new Set(mobilizationPlan.target?.equipment ? Object.keys(mobilizationPlan.target.equipment) : []);
      const duplicated = Object.keys(recipient.channels.prepositioned).filter((model) =>
        targetModels.has(model),
      );
      if (duplicated.length > 0) {
        throw new TrialError(
          "NEEDS_RULING",
          "summary",
          `返德预置与普通动员重复给付：${recipient.unitId} / ${mobilizationPlan.planId}`,
          {
            missing: [`mobilization.${mobilizationPlan.planId}.conflict`],
            details: { unitId: recipient.unitId, planId: mobilizationPlan.planId, models: duplicated },
          },
        );
      }
    }
  }
}

interface RecipientConversion {
  reconciliation: ReforgerReconciliationRecord[];
  nodeTargets: Record<string, Record<string, number>>;
  airliftNodeTargets: Record<string, Record<string, number>>;
  airlift: ReforgerAirliftState;
  removedPrepositioned: Record<string, number>;
  carried: Record<string, number>;
  airliftDeclared: Record<string, number>;
}

function convertRecipientNode(
  state: CampaignState,
  recipient: ReforgerRecipientPlan,
  nodes: FormationNode[],
): RecipientConversion {
  const nodeTargets: Record<string, Record<string, number>> = {};
  const airliftNodeTargets: Record<string, Record<string, number>> = {};
  const removedPrepositioned: Record<string, number> = {};
  const reconciliation: ReforgerReconciliationRecord[] = [];
  const models = new Set([
    ...Object.keys(recipient.target),
    ...Object.keys(recipient.channels.prepositioned),
    ...Object.keys(recipient.channels.airlift),
  ]);
  for (const model of [...models].sort()) {
    const expectedPre = recipient.channels.prepositioned[model] ?? 0;
    const expectedAir = recipient.channels.airlift[model] ?? 0;
    const existing = readModelByNode(nodes, model);
    const legacyDirect = existing.total;
    if (expectedPre > 0) {
      if (legacyDirect === 0) {
        nodeTargets[model] = { [recipient.targetNodeId]: expectedPre };
      } else if (legacyDirect === expectedPre) {
        nodeTargets[model] = existing.byNode;
      } else {
        throw new TrialError(
          "NEEDS_RULING",
          "summary",
          `返德者 ${recipient.unitId} 的 ${model} 实有与预置目标不一致`,
          { details: { unitId: recipient.unitId, model, existing: legacyDirect, expectedPre } },
        );
      }
    }
    if (expectedAir > 0) {
      if (legacyDirect === 0) {
        airliftNodeTargets[model] = { [recipient.targetNodeId]: expectedAir };
      } else if (legacyDirect === expectedAir) {
        airliftNodeTargets[model] = existing.byNode;
      } else {
        // 同一型号只允许一个渠道，若同时声明预置与另运会由上方的渠道分类校验拒绝。
        throw new TrialError(
          "NEEDS_RULING",
          "summary",
          `返德者 ${recipient.unitId} 的 ${model} 另运目标与实有不一致`,
          { details: { unitId: recipient.unitId, model, existing: legacyDirect, expectedAir } },
        );
      }
    }
    if (expectedPre > 0 || expectedAir > 0) {
      removeEquipmentFromNodes(nodes, model);
      removedPrepositioned[model] = expectedPre;
    }
    const prepared = recipient.channels.prepositioned[model] ?? 0;
    const airlift = recipient.channels.airlift[model] ?? 0;
    const carried = recipient.channels.carried[model] ?? 0;
    reconciliation.push({
      scope: "recipient",
      groupId: recipient.groupId,
      recipientId: recipient.unitId,
      model,
      target: recipient.target[model] ?? 0,
      carried,
      prepositioned: prepared,
      airlift,
      legacyDirect,
      transferredOut: prepared + airlift,
      ...(legacyDirect === 0 && prepared > 0 ? { note: "旧发放表目标，H+0 实有为 0" } : {}),
    });
  }
  // Carried light equipment stays with personnel; 4ID has no legacy items, add declared carried set.
  for (const [model, expected] of Object.entries(recipient.channels.carried).sort()) {
    const existing = readModelByNode(nodes, model).total;
    if (existing === 0 && expected > 0) {
      const targetNode = nodes.find((node) => node.id === recipient.targetNodeId);
      if (!targetNode) {
        throw new TrialError("NEEDS_RULING", "summary", `返德者接收节点不存在：${recipient.targetNodeId}`);
      }
      addEquipmentToNode(targetNode, model, expected, "返德者随身装备（剧本设定）");
    } else if (existing !== expected) {
      throw new TrialError(
        "NEEDS_RULING",
        "summary",
        `返德者 ${recipient.unitId} 的随身装备 ${model} 与旧账不一致`,
        { details: { unitId: recipient.unitId, model, existing, expected } },
      );
    }
  }
  return {
    reconciliation,
    nodeTargets,
    airliftNodeTargets,
    airlift: {
      remaining: { ...recipient.channels.airlift },
      delivered: false,
    },
    removedPrepositioned,
    carried: { ...recipient.channels.carried },
    airliftDeclared: { ...recipient.channels.airlift },
  };
}

export function initializeReforgerState(
  state: CampaignState,
  raw: unknown,
  options: ReforgerOptions = {},
): ReforgerState {
  const started = performance.now();
  try {
    const plan = normalizeReforgerPlan(raw);
    for (const recipient of plan.recipients) {
      validateRecipientTree(state, recipient);
      if (state.units[recipient.unitId]) {
        throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${recipient.unitId} 开局必须离图`, {
          details: { unitId: recipient.unitId },
        });
      }
    }
    checkMobilizationConflicts(state, plan);
    const siteById = new Map(plan.sites.map((site) => [site.id, site]));
    const groupById = new Map(plan.groups.map((group) => [group.groupId, group]));
    const depots: Record<string, ReforgerDepotState> = {};
    for (const site of plan.sites) {
      depots[site.id] = { siteId: site.id, models: {} };
    }
    const reconciliation: ReforgerReconciliationRecord[] = [];
    const conversions = new Map<string, RecipientConversion>();
    const treeNodes = state.formations.nodes;
    for (const recipient of plan.recipients) {
      const subtree = collectSubtreeNodes(state.formations, recipient.nodeId);
      const conversion = convertRecipientNode(state, recipient, subtree);
      conversions.set(recipient.unitId, conversion);
      reconciliation.push(...conversion.reconciliation);
    }
    // Initialize each group/model depot pool from floor(coverage * Q), distributed by site weight.
    const quotas = new Map<string, Record<string, number>>();
    for (const group of plan.groups) {
      const models = new Set<string>();
      for (const recipient of plan.recipients.filter((item) => item.groupId === group.groupId)) {
        for (const model of Object.keys(recipient.channels.prepositioned)) models.add(model);
      }
      for (const model of [...models].sort()) {
        const groupRecipients = plan.recipients.filter((item) => item.groupId === group.groupId);
        const targetTotal = groupRecipients.reduce(
          (sum, recipient) => sum + (recipient.channels.prepositioned[model] ?? 0),
          0,
        );
        if (targetTotal <= 0) continue;
        const initialTotal = Math.floor((targetTotal * plan.coverageBasisPoints) / 10000);
        const weights = group.siteIds.map((siteId) => ({
          id: siteId,
          weight: siteById.get(siteId)?.weight ?? 0,
        }));
        const allocation = allocateInteger(initialTotal, weights);
        let legacyTransferred = 0;
        let airliftInTransit = 0;
        let carriedRetained = 0;
        for (const recipient of groupRecipients) {
          const conversion = conversions.get(recipient.unitId)!;
          legacyTransferred += conversion.removedPrepositioned[model] ?? 0;
          airliftInTransit += conversion.airliftDeclared[model] ?? 0;
          carriedRetained += conversion.carried[model] ?? 0;
        }
        for (const siteId of group.siteIds) {
          const amount = allocation[siteId] ?? 0;
          if (amount <= 0) continue;
          depots[siteId]!.models[model] = {
            initial: amount,
            remaining: amount,
            destroyed: 0,
            alliedDrawn: 0,
            reforgerIssued: 0,
            residual: 0,
          };
        }
        const participants = groupRecipients.map((recipient) => ({
          id: recipient.unitId,
          target: recipient.channels.prepositioned[model] ?? 0,
          issued: 0,
        }));
        quotas.set(`${group.groupId}:${model}`, allocateQuotas(participants, initialTotal));
        reconciliation.push({
          scope: "group",
          groupId: group.groupId,
          model,
          target: targetTotal,
          carried: carriedRetained,
          prepositioned: targetTotal,
          airlift: airliftInTransit,
          legacyDirect: legacyTransferred,
          transferredOut: legacyTransferred,
          depotInitial: initialTotal,
          extraReserve: initialTotal - targetTotal,
          ...(legacyTransferred === 0 && targetTotal > 0 ? { note: "第4师旧发放表目标，期初仓库按剧本覆盖率初始化" } : {}),
        });
      }
    }
    const recipients: Record<string, ReforgerRecipientState> = {};
    for (const recipient of plan.recipients) {
      const conversion = conversions.get(recipient.unitId)!;
      const segments: ReforgerRecipientState["segments"] = {};
      for (const [model, target] of Object.entries(recipient.channels.prepositioned).sort()) {
        if (target <= 0) continue;
        const quota = quotas.get(`${recipient.groupId}:${model}`)?.[recipient.unitId] ?? target;
        segments[model] = {
          startHour: recipient.arrivalHour,
          startIssued: 0,
          quota,
          endHour: recipient.refitEndHour,
        };
      }
      recipients[recipient.unitId] = {
        unitId: recipient.unitId,
        planVersion: plan.planVersion,
        groupId: recipient.groupId,
        nodeId: recipient.nodeId,
        side: recipient.side,
        arrivingHour: recipient.arrivalHour,
        refitEndHour: recipient.refitEndHour,
        assemblyHour: recipient.assemblyHour,
        availableHour: recipient.availableHour,
        airliftDeliveryHour: recipient.airliftDeliveryHour ?? recipient.availableHour,
        arrived: false,
        refitComplete: false,
        assembled: false,
        issued: {},
        segments,
        target: { ...recipient.channels.prepositioned },
        nodeTargets: conversion.nodeTargets,
        nodeIssued: {},
        airliftNodeTargets: conversion.airliftNodeTargets,
        airlift: conversion.airlift,
        ...(recipient.requiredMobilizationPlanId
          ? { requiredMobilizationPlanId: recipient.requiredMobilizationPlanId }
          : {}),
      };
    }
    const stateRef: ReforgerState = {
      schemaVersion: 1,
      planVersion: plan.planVersion,
      planDigest: digestOf(plan),
      plan,
      depots,
      recipients,
      reconciliation,
      appliedEvents: {},
      appliedSourceRefs: {},
      siteWeights: Object.fromEntries(plan.sites.map((site) => [site.id, site.weight])),
    };
    const synced = syncUnitProjection(state);
    Object.assign(state, synced);
    options.logger?.info("reforger.loaded", {
      operation: "reforger",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: state.hour,
      ...(options.trialId ? { trialId: options.trialId } : {}),
      ...(options.phase ? { phase: options.phase } : {}),
      durationMs: performance.now() - started,
      counts: {
        sites: plan.sites.length,
        groups: plan.groups.length,
        recipients: plan.recipients.length,
        depots: Object.keys(depots).length,
        models: Object.keys(plan.modelClassification).length,
      },
    });
    return stateRef;
  } catch (error) {
    if (error instanceof TrialError) {
      options.logger?.warn("reforger.failed", {
        operation: "reforger",
        result: "failed",
        campaignId: state.campaignId,
        gameHour: state.hour,
        ...(options.phase ? { phase: options.phase } : {}),
        ...(options.trialId ? { trialId: options.trialId } : {}),
        durationMs: performance.now() - started,
        errorCode: error.code,
        counts: { officialStateChanged: false },
      });
    }
    throw error;
  }
}

export function attachReforgerPlan(
  state: CampaignState,
  raw: unknown,
  options: ReforgerOptions = {},
): ReforgerState {
  if (state.reforger) {
    throw new TrialError("INVALID_RULING", "summary", "战局已绑定返德者计划，不能重复加载");
  }
  const reforger = initializeReforgerState(state, raw, options);
  state.reforger = reforger;
  return reforger;
}

export function ensureReforgerState(state: CampaignState): ReforgerState | undefined {
  const reforger = state.reforger;
  if (!reforger) return undefined;
  if (
    !reforger ||
    reforger.schemaVersion !== 1 ||
    typeof reforger.planVersion !== "string" ||
    !reforger.planVersion.trim() ||
    !reforger.plan ||
    typeof reforger.planVersion !== "string"
  ) {
    throw new TrialError("NEEDS_RULING", "summary", "返德者计划版本缺失或无效", {
      missing: ["reforger.planVersion"],
    });
  }
  if (reforger.plan.planVersion !== reforger.planVersion) {
    throw new TrialError("INVALID_RULING", "summary", "返德者计划版本与快照绑定不一致", {
      details: { snapshotVersion: reforger.planVersion, planVersion: reforger.plan.planVersion },
    });
  }
  const actualDigest = digestOf(reforger.plan);
  if (typeof reforger.planDigest !== "string" || reforger.planDigest !== actualDigest) {
    throw new TrialError("INVALID_RULING", "summary", "返德者计划摘要与快照绑定不一致", {
      details: { expected: reforger.planDigest, actual: actualDigest },
    });
  }
  validateReforgerState(state);
  return reforger;
}

export function validateReforgerState(state: CampaignState): void {
  const reforger = state.reforger;
  if (!reforger) return;
  for (const [siteId, depot] of Object.entries(reforger.depots)) {
    for (const [model, modelState] of Object.entries(depot.models)) {
      const values = [
        modelState.initial,
        modelState.remaining,
        modelState.destroyed,
        modelState.alliedDrawn,
        modelState.reforgerIssued,
      ];
      if (values.some((value) => !Number.isInteger(value) || value < 0)) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者仓库库存无效：${siteId}/${model}`, {
          details: { siteId, model, values },
        });
      }
      if (
        modelState.initial !==
        modelState.remaining +
          modelState.destroyed +
          modelState.alliedDrawn +
          modelState.reforgerIssued
      ) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者仓库守恒失败：${siteId}/${model}`, {
          details: { siteId, model, ...modelState },
        });
      }
      if (!Number.isInteger(modelState.residual) || modelState.residual < 0 || modelState.residual >= 10000) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者损毁残差异常：${siteId}/${model}`, {
          details: { siteId, model, residual: modelState.residual },
        });
      }
      if (modelState.remaining === 0 && modelState.residual !== 0) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者零库存未清除残差：${siteId}/${model}`, {
          details: { siteId, model },
        });
      }
    }
  }
  for (const [unitId, recipient] of Object.entries(reforger.recipients)) {
    for (const [model, issued] of Object.entries(recipient.issued)) {
      const target = recipient.target[model] ?? 0;
      if (!Number.isInteger(issued) || issued < 0 || issued > target) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者累计已发越界：${unitId}/${model}`, {
          details: { unitId, model, issued, target },
        });
      }
      const segment = recipient.segments[model];
      if (segment) {
        if (segment.quota < issued || segment.quota > target || segment.startIssued > segment.quota) {
          throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者发放段额度越界：${unitId}/${model}`, {
            details: { unitId, model, issued, segment, target },
          });
        }
      }
    }
    for (const [model, target] of Object.entries(recipient.target)) {
      const nodeTargets = recipient.nodeTargets[model] ?? {};
      const nodeSum = Object.values(nodeTargets).reduce((sum, value) => sum + value, 0);
      if (nodeSum !== target) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者节点目标合计不一致：${unitId}/${model}`, {
          details: { unitId, model, target, nodeSum },
        });
      }
      const nodeIssued = recipient.nodeIssued?.[model] ?? {};
      const issuedSum = Object.values(nodeIssued).reduce((sum, value) => sum + value, 0);
      const issued = recipient.issued[model] ?? 0;
      if (issuedSum !== issued) {
        throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者节点已发合计不一致：${unitId}/${model}`, {
          details: { unitId, model, issued, issuedSum },
        });
      }
      for (const [nodeId, amount] of Object.entries(nodeIssued)) {
        if (amount < 0 || amount > (nodeTargets[nodeId] ?? 0)) {
          throw new TrialError("RESOURCE_CONFLICT", "summary", `返德者节点已发越界：${unitId}/${model}/${nodeId}`, {
            details: { unitId, model, nodeId, amount, target: nodeTargets[nodeId] ?? 0 },
          });
        }
      }
    }
  }
}

export function reforgerPlanDigestInput(state: CampaignState): unknown {
  if (!state.reforger) return undefined;
  return {
    planVersion: state.reforger.planVersion,
    planDigest: state.reforger.planDigest,
    recipients: Object.keys(state.reforger.recipients).sort(),
    sites: Object.keys(state.reforger.depots).sort(),
  };
}
