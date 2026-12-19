import { TrialError } from "../simulation/errors.js";
import { isSide, type Side } from "../model/types.js";
import type {
  ReforgerChannel,
  ReforgerGroup,
  ReforgerPlan,
  ReforgerRecipientPlan,
  ReforgerSite,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validGeo(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.lat === "number" &&
    typeof value.lon === "number" &&
    Number.isFinite(value.lat) &&
    Number.isFinite(value.lon) &&
    value.lat >= -90 &&
    value.lat <= 90 &&
    value.lon >= -180 &&
    value.lon <= 180
  );
}

function integer(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label} 必须为非负整数`, {
      details: { field: label },
    });
  }
  return value;
}

function hour(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label} 必须为非负有限小时`, {
      details: { field: label },
    });
  }
  return value;
}

function nonEmpty(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者计划缺少 ${label}`, {
      missing: [label],
    });
  }
  return value.trim();
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label} 必须为非空字符串数组`, {
      details: { field: label },
    });
  }
  const list = value.map((item) => (item as string).trim());
  if (new Set(list).size !== list.length) {
    throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label} 含重复编号`, {
      details: { field: label },
    });
  }
  return list;
}

function quantityMap(raw: unknown, label: string): Record<string, number> {
  if (raw === undefined) return {};
  if (!isRecord(raw)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label} 必须是型号数量表`);
  }
  const output: Record<string, number> = {};
  for (const key of Object.keys(raw).sort()) {
    if (!key.trim()) {
      throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label} 含空型号`);
    }
    const value = raw[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new TrialError("INVALID_RULING", "summary", `返德者计划 ${label}.${key} 必须为非负整数`, {
        details: { field: `${label}.${key}` },
      });
    }
    if (value > 0) output[key] = value;
  }
  return output;
}

function normalizeSite(raw: unknown, index: number): ReforgerSite {
  if (!isRecord(raw)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者站点[${index}] 无效`);
  }
  const id = nonEmpty(raw.id, `sites[${index}].id`);
  const name = nonEmpty(raw.name, `sites.${id}.name`);
  const town = nonEmpty(raw.town, `sites.${id}.town`);
  const region = nonEmpty(raw.region, `sites.${id}.region`);
  if (!validGeo(raw.location)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者站点 ${id} 坐标无效`, {
      details: { siteId: id },
    });
  }
  const weight = raw.weight;
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0) {
    throw new TrialError("INVALID_RULING", "summary", `返德者站点 ${id} 权重无效`, {
      details: { siteId: id },
    });
  }
  const warehouseCount = integer(raw.warehouseCount, `sites.${id}.warehouseCount`);
  if (!isRecord(raw.evidence)) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者站点 ${id} 缺少史料依据`, {
      missing: [`sites.${id}.evidence`],
    });
  }
  const location = raw.location as { lat: number; lon: number };
  return {
    ...structuredClone(raw),
    id,
    name,
    town,
    ...(typeof raw.historicalName === "string" ? { historicalName: raw.historicalName } : {}),
    region,
    location: { lat: location.lat, lon: location.lon },
    locationAccuracy: raw.locationAccuracy === "documented" ? "documented" : "approximate",
    warehouseCount,
    weight,
    weightBasis:
      raw.weightBasis === "documented"
        ? "documented"
        : raw.weightBasis === "median-proxy"
          ? "median-proxy"
          : "scenario-proxy",
    era: typeof raw.era === "string" && raw.era.trim() ? raw.era : "1980",
    estimate: raw.estimate !== false,
    selectable: raw.selectable !== false,
    evidence: structuredClone(raw.evidence),
  } as ReforgerSite;
}

function normalizeGroup(raw: unknown, index: number): ReforgerGroup {
  if (!isRecord(raw)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者分组[${index}] 无效`);
  }
  const groupId = nonEmpty(raw.groupId, `groups[${index}].groupId`);
  if (!isSide(raw.side as string)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者分组 ${groupId} 阵营无效`);
  }
  return {
    ...structuredClone(raw),
    groupId,
    side: raw.side as Side,
    siteIds: stringArray(raw.siteIds, `groups.${groupId}.siteIds`),
    recipientIds: stringArray(raw.recipientIds, `groups.${groupId}.recipientIds`),
  } as ReforgerGroup;
}

function normalizeRecipient(
  raw: unknown,
  index: number,
  classification: Record<string, ReforgerChannel>,
): ReforgerRecipientPlan {
  if (!isRecord(raw)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者受领单位[${index}] 无效`);
  }
  const unitId = nonEmpty(raw.unitId, `recipients[${index}].unitId`);
  const groupId = nonEmpty(raw.groupId, `recipients.${unitId}.groupId`);
  const nodeId = nonEmpty(raw.nodeId, `recipients.${unitId}.nodeId`);
  const targetNodeId = nonEmpty(raw.targetNodeId, `recipients.${unitId}.targetNodeId`);
  if (!isSide(raw.side as string)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${unitId} 阵营无效`);
  }
  const arrivalHour = hour(raw.arrivalHour, `recipients.${unitId}.arrivalHour`);
  const refitEndHour = hour(raw.refitEndHour, `recipients.${unitId}.refitEndHour`);
  const assemblyHour = hour(raw.assemblyHour, `recipients.${unitId}.assemblyHour`);
  const availableHour = hour(raw.availableHour, `recipients.${unitId}.availableHour`);
  if (refitEndHour < arrivalHour || assemblyHour < refitEndHour || availableHour < assemblyHour) {
    throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${unitId} 时限反转`, {
      details: { unitId, arrivalHour, refitEndHour, assemblyHour, availableHour },
    });
  }
  if (!validGeo(raw.location)) {
    throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${unitId} 接收地无效`, {
      details: { unitId },
    });
  }
  const target = quantityMap(raw.target, `recipients.${unitId}.target`);
  const channelsRaw = isRecord(raw.channels) ? raw.channels : undefined;
  if (!channelsRaw) {
    throw new TrialError("NEEDS_RULING", "summary", `返德者受领单位 ${unitId} 缺少渠道清单`, {
      missing: [`recipients.${unitId}.channels`],
    });
  }
  const channels = {
    carried: quantityMap(channelsRaw.carried, `recipients.${unitId}.channels.carried`),
    prepositioned: quantityMap(
      channelsRaw.prepositioned,
      `recipients.${unitId}.channels.prepositioned`,
    ),
    airlift: quantityMap(channelsRaw.airlift, `recipients.${unitId}.channels.airlift`),
  };
  const allModels = new Set([
    ...Object.keys(target),
    ...Object.keys(channels.carried),
    ...Object.keys(channels.prepositioned),
    ...Object.keys(channels.airlift),
  ]);
  for (const model of [...allModels].sort()) {
    const channel = classification[model];
    if (!channel) {
      throw new TrialError("NEEDS_RULING", "summary", `返德者装备型号 ${model} 未分类`, {
        missing: [`modelClassification.${model}`],
        details: { unitId, model },
      });
    }
    const declared = target[model] ?? 0;
    const counts = {
      carried: channels.carried[model] ?? 0,
      prepositioned: channels.prepositioned[model] ?? 0,
      airlift: channels.airlift[model] ?? 0,
    };
    const channelTotal = counts.carried + counts.prepositioned + counts.airlift;
    if (channelTotal !== declared) {
      throw new TrialError(
        "INVALID_RULING",
        "summary",
        `返德者受领单位 ${unitId} 的 ${model} 渠道合计与目标不一致`,
        { details: { unitId, model, declared, channels: counts } },
      );
    }
    if (counts[channel] !== declared) {
      throw new TrialError(
        "INVALID_RULING",
        "summary",
        `返德者受领单位 ${unitId} 的 ${model} 渠道与型号分类不一致`,
        { details: { unitId, model, expectedChannel: channel, channels: counts } },
      );
    }
  }
  return {
    ...structuredClone(raw),
    unitId,
    ...(typeof raw.name === "string" ? { name: raw.name } : {}),
    side: raw.side as Side,
    groupId,
    nodeId,
    targetNodeId,
    arrivalHour,
    refitEndHour,
    assemblyHour,
    availableHour,
    ...(raw.airliftDeliveryHour !== undefined
      ? { airliftDeliveryHour: hour(raw.airliftDeliveryHour, `recipients.${unitId}.airliftDeliveryHour`) }
      : {}),
    target,
    channels,
    location: {
      lat: (raw.location as { lat: number }).lat,
      lon: (raw.location as { lon: number }).lon,
    },
  } as ReforgerRecipientPlan;
}

export function normalizeReforgerPlan(raw: unknown): ReforgerPlan {
  if (!isRecord(raw)) {
    throw new TrialError("INVALID_RULING", "summary", "返德者计划必须是对象");
  }
  if (raw.schemaVersion !== 1) {
    throw new TrialError("NEEDS_RULING", "summary", "返德者计划版本缺失或不受支持", {
      missing: ["schemaVersion"],
      details: { schemaVersion: raw.schemaVersion },
    });
  }
  const planVersion = nonEmpty(raw.planVersion, "planVersion");
  if (!Array.isArray(raw.sites) || raw.sites.length === 0) {
    throw new TrialError("NEEDS_RULING", "summary", "返德者计划缺少站点清单", {
      missing: ["sites"],
    });
  }
  if (!Array.isArray(raw.groups) || raw.groups.length === 0) {
    throw new TrialError("NEEDS_RULING", "summary", "返德者计划缺少分组清单", {
      missing: ["groups"],
    });
  }
  if (!Array.isArray(raw.recipients) || raw.recipients.length === 0) {
    throw new TrialError("NEEDS_RULING", "summary", "返德者计划缺少受领单位清单", {
      missing: ["recipients"],
    });
  }
  if (!isRecord(raw.modelClassification)) {
    throw new TrialError("NEEDS_RULING", "summary", "返德者计划缺少型号渠道分类", {
      missing: ["modelClassification"],
    });
  }
  const classification: Record<string, ReforgerChannel> = {};
  for (const [model, value] of Object.entries(raw.modelClassification)) {
    if (value !== "carried" && value !== "prepositioned" && value !== "airlift") {
      throw new TrialError("INVALID_RULING", "summary", `返德者型号 ${model} 渠道无效`);
    }
    classification[model] = value;
  }
  const sites = raw.sites.map(normalizeSite);
  const siteIds = sites.map((site) => site.id);
  if (new Set(siteIds).size !== siteIds.length) {
    throw new TrialError("INVALID_RULING", "summary", "返德者站点编号重复", {
      details: { siteIds },
    });
  }
  const groups = raw.groups.map(normalizeGroup);
  const groupIds = groups.map((group) => group.groupId);
  if (new Set(groupIds).size !== groupIds.length) {
    throw new TrialError("INVALID_RULING", "summary", "返德者分组编号重复", {
      details: { groupIds },
    });
  }
  const recipients = raw.recipients.map((item, index) =>
    normalizeRecipient(item, index, classification),
  );
  const recipientIds = recipients.map((item) => item.unitId);
  if (new Set(recipientIds).size !== recipientIds.length) {
    throw new TrialError("INVALID_RULING", "summary", "返德者受领单位编号重复", {
      details: { recipientIds },
    });
  }
  const siteSet = new Set(siteIds);
  const recipientSet = new Set(recipientIds);
  const groupSet = new Set(groupIds);
  for (const group of groups) {
    for (const siteId of group.siteIds) {
      if (!siteSet.has(siteId)) {
        throw new TrialError("INVALID_RULING", "summary", `返德者分组 ${group.groupId} 引用未知站点 ${siteId}`);
      }
    }
    for (const unitId of group.recipientIds) {
      if (!recipientSet.has(unitId)) {
        throw new TrialError("INVALID_RULING", "summary", `返德者分组 ${group.groupId} 引用未知受领单位 ${unitId}`);
      }
    }
  }
  for (const recipient of recipients) {
    const group = groups.find((item) => item.groupId === recipient.groupId);
    if (!group) {
      throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${recipient.unitId} 引用未知分组 ${recipient.groupId}`);
    }
    if (!group.recipientIds.includes(recipient.unitId)) {
      throw new TrialError("INVALID_RULING", "summary", `返德者分组 ${group.groupId} 未列受领单位 ${recipient.unitId}`);
    }
    if (group.side !== recipient.side) {
      throw new TrialError("INVALID_RULING", "summary", `返德者受领单位 ${recipient.unitId} 与分组阵营不一致`);
    }
  }
  const basisPointsRaw = raw.coverageBasisPoints;
  const ratioRaw = raw.coverageRatio;
  let coverageBasisPoints: number;
  if (basisPointsRaw !== undefined) {
    coverageBasisPoints = integer(basisPointsRaw, "coverageBasisPoints");
  } else if (typeof ratioRaw === "number" && Number.isFinite(ratioRaw) && ratioRaw > 0) {
    coverageBasisPoints = Math.round(ratioRaw * 10000);
  } else {
    coverageBasisPoints = 12000;
  }
  if (coverageBasisPoints <= 0) {
    throw new TrialError("INVALID_RULING", "summary", "返德者覆盖率必须为正");
  }
  const alliedRaw = Array.isArray(raw.alliedReceivers) ? raw.alliedReceivers : [];
  const alliedReceivers = alliedRaw.map((item, index) => {
    if (!isRecord(item) || typeof item.nodeId !== "string" || !item.nodeId.trim()) {
      throw new TrialError("INVALID_RULING", "summary", `返德者盟军接收节点[${index}] 无效`);
    }
    return {
      ...structuredClone(item),
      nodeId: item.nodeId.trim(),
      ...(item.side !== undefined ? { side: item.side } : {}),
    } as ReforgerPlan["alliedReceivers"][number];
  });
  return {
    ...structuredClone(raw),
    schemaVersion: 1,
    planVersion,
    coverageRatio: coverageBasisPoints / 10000,
    coverageBasisPoints,
    era: typeof raw.era === "string" && raw.era.trim() ? raw.era : "1980",
    estimate: raw.estimate !== false,
    modelClassification: classification,
    sites,
    groups,
    recipients,
    alliedReceivers,
  } as ReforgerPlan;
}

export function validateReforgerPlanReferences(plan: ReforgerPlan): void {
  for (const recipient of plan.recipients) {
    for (const model of Object.keys(recipient.target)) {
      if (!(model in plan.modelClassification)) {
        throw new TrialError("NEEDS_RULING", "summary", `返德者受领单位 ${recipient.unitId} 缺少型号分类 ${model}`, {
          missing: [`modelClassification.${model}`],
        });
      }
    }
  }
}
