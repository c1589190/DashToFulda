import type { CampaignState } from "../model/campaign.js";
import type { OrderAction } from "../orders/types.js";
import { TrialError } from "../simulation/errors.js";

export interface AlliedDrawParams {
  depotId: string;
  model: string;
  quantity: number;
  receivingNodeId: string;
}

function pickString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

export function extractActionParams(action: OrderAction): Partial<AlliedDrawParams> & {
  orderAuthorization?: string;
} {
  const params = (action.parameters ?? {}) as Record<string, unknown>;
  const rawQuantity = params.quantity ?? params.amount ?? action.targetId;
  const quantity =
    typeof rawQuantity === "number"
      ? rawQuantity
      : typeof rawQuantity === "string" && rawQuantity.trim() && Number.isFinite(Number(rawQuantity))
        ? Number(rawQuantity)
        : undefined;
  return {
    depotId: pickString(params.depotId, params.depot, params.siteId),
    model: pickString(params.model, params.equipmentModel, params.resourceType),
    quantity,
    receivingNodeId: pickString(
      params.receivingNodeId,
      params.receiverNodeId,
      params.receiverNode,
      params.receivingNode,
    ),
    orderAuthorization: pickString(params.orderAuthorization, params.authorizationRef, params.orderRef),
  };
}

export function assertAlliedDrawParams(state: CampaignState, params: AlliedDrawParams): void {
  const reforger = state.reforger;
  if (!reforger) {
    throw new TrialError("INVALID_RULING", "summary", "当前战局未启用返德者预置仓库");
  }
  if (!params.depotId || !params.model || !params.receivingNodeId) {
    throw new TrialError("NEEDS_RULING", "summary", "欧洲友军提领缺少仓库、型号或接收节点", {
      missing: ["alliedDraw"],
    });
  }
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new TrialError("INVALID_RULING", "summary", "欧洲友军提领数量必须为正整数", {
      details: { quantity: params.quantity },
    });
  }
  const site = reforger.plan.sites.find((item) => item.id === params.depotId);
  if (!site || !reforger.depots[params.depotId]) {
    throw new TrialError("NEEDS_RULING", "summary", `欧洲友军提领引用未知仓库 ${params.depotId}`, {
      missing: [`reforger.sites.${params.depotId}`],
    });
  }
  const group = reforger.plan.groups.find((item) => item.siteIds.includes(site.id));
  const allowed = new Set(
    reforger.plan.recipients
      .filter((recipient) => recipient.groupId === group?.groupId)
      .flatMap((recipient) => Object.keys(recipient.channels.prepositioned)),
  );
  if (reforger.plan.modelClassification[params.model] !== "prepositioned" && !allowed.has(params.model)) {
    throw new TrialError("INVALID_RULING", "summary", `欧洲友军提领型号不在预置清单：${params.model}`, {
      details: { model: params.model },
    });
  }
  if (!allowed.has(params.model)) {
    throw new TrialError("INVALID_RULING", "summary", `欧洲友军提领型号不属于该仓库组：${params.model}`, {
      details: { model: params.model, depotId: params.depotId },
    });
  }
  if (!reforger.plan.alliedReceivers.some((receiver) => receiver.nodeId === params.receivingNodeId)) {
    throw new TrialError("NEEDS_RULING", "summary", `接收节点不在欧洲盟军白名单：${params.receivingNodeId}`, {
      missing: [`alliedReceivers.${params.receivingNodeId}`],
    });
  }
  const node = state.formations.nodes.find((item) => item.id === params.receivingNodeId);
  if (!node || node.metadata?.offMap) {
    throw new TrialError("NEEDS_RULING", "summary", `欧洲盟军接收节点不存在或尚未在图：${params.receivingNodeId}`, {
      missing: [`formation.nodes.${params.receivingNodeId}`],
    });
  }
  const nodeSide = node.side ?? group?.side;
  if (group && nodeSide && nodeSide !== group.side) {
    throw new TrialError("NEEDS_RULING", "summary", `欧洲盟军接收节点阵营不符：${params.receivingNodeId}`, {
      details: { receivingNodeId: params.receivingNodeId, expected: group.side, actual: nodeSide },
    });
  }
  const receiver = reforger.plan.alliedReceivers.find((item) => item.nodeId === params.receivingNodeId);
  if (receiver?.side && group && receiver.side !== group.side) {
    throw new TrialError("INVALID_RULING", "summary", `欧洲盟军接收节点白名单阵营不符：${params.receivingNodeId}`);
  }
}
