import { ensureDeploymentDocument } from "../deployment/deployments.js";
import type { CampaignState } from "../model/campaign.js";
import { isSide, type Side } from "../model/types.js";
import { TrialError } from "../simulation/errors.js";
import { toGameSeconds } from "../simulation/r1-time.js";
import type { TimeWindow } from "../simulation/types.js";
import { isRecord } from "./stock.js";
import { stringList } from "./extract.js";
import type {
  MobilizationRulingInput,
  MobilizationRulingRecord,
} from "./types.js";

export interface RoundEventReference {
  eventId: string;
  startHour: number;
  endHour: number;
  effectiveHour?: number;
}

export function severityToReduction(severity: string): number | undefined {
  const value = severity.trim().toLowerCase();
  if (["general", "low", "light", "一般", "轻微"].includes(value)) return 0.33;
  if (["medium", "moderate", "中等", "中度"].includes(value)) return 0.66;
  if (["severe", "heavy", "serious", "严重", "重度", "完全"].includes(value)) return 1;
  return undefined;
}

function parseReduction(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (Number.isInteger(raw) && raw > 1 && raw <= 100) return raw / 100;
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const numeric = Number(trimmed.replace(/%$/, ""));
    if (!Number.isFinite(numeric)) return undefined;
    if (trimmed.endsWith("%")) return numeric / 100;
    if (Number.isInteger(numeric) && numeric > 1 && numeric <= 100) return numeric / 100;
    return numeric;
  }
  return undefined;
}

function nodeIdList(raw: MobilizationRulingInput): string[] {
  const scope = raw.scope;
  const fromScope = Array.isArray(scope)
    ? stringList(scope)
    : isRecord(scope)
      ? [
          ...stringList(scope.nodeIds),
          ...stringList((scope as Record<string, unknown>).formationNodeIds),
        ]
      : [];
  return [
    ...new Set([
      ...stringList(raw.nodeIds),
      ...stringList(raw.nodes),
      ...stringList(raw.formationNodeIds),
      ...fromScope,
    ]),
  ];
}

/** 只展开当前部署范围，独立部署的下属需单独列为参与方。 */
export function expandScopeToPlanNodes(
  state: CampaignState,
  scopeNodeIds: string[],
): string[] {
  const planNodes = new Set(Object.keys(state.mobilization?.nodes ?? {}));
  if (planNodes.size === 0) return [];
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  for (const node of state.formations.nodes) {
    if (!node.parent_id) continue;
    const list = children.get(node.parent_id) ?? [];
    list.push(node.id);
    children.set(node.parent_id, list);
  }
  const anchors = new Set(ensureDeploymentDocument(state).entities.map((entity) => entity.formationNodeId));
  const output = new Set<string>();
  for (const root of scopeNodeIds) {
    if (!nodes.has(root)) {
      throw new TrialError("NEEDS_RULING", "summary", `动员裁定引用未知编制节点：${root}`, {
        missing: [`mobilization.nodeIds.${root}`],
      });
    }
    const stack = [root];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current !== root && anchors.has(current)) continue;
      if (planNodes.has(current)) output.add(current);
      for (const childId of children.get(current) ?? []) stack.push(childId);
    }
  }
  return [...output].sort();
}

function validateEventRefs(
  rulingId: string,
  eventIds: string[],
  events: Map<string, RoundEventReference>,
  window: TimeWindow,
  stopHour: number | undefined,
): void {
  if (eventIds.length === 0) {
    throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${rulingId} 缺少事件引用`, {
      missing: [`mobilizationRulings.${rulingId}.eventIds`],
    });
  }
  for (const eventId of eventIds) {
    if (!events.has(eventId)) {
      throw new TrialError(
        "INVALID_RULING",
        "summary",
        `动员裁定 ${rulingId} 引用的事件 ${eventId} 不属于当前回合`,
        { details: { rulingId, eventId, reason: "cross-round-reference" } },
      );
    }
  }
  if (stopHour !== undefined) {
    const stopSecond = toGameSeconds(stopHour);
    const startSecond = toGameSeconds(window.startHour);
    const endSecond = toGameSeconds(window.endHour);
    if (stopSecond < startSecond || stopSecond > endSecond) {
      throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${rulingId} 时刻超出本轮时间窗`, {
        details: { rulingId, stopHour },
      });
    }
    const ranges = eventIds.map((id) => events.get(id)!);
    const minStart = Math.min(...ranges.map((item) => toGameSeconds(item.startHour)));
    const maxEnd = Math.max(...ranges.map((item) => toGameSeconds(item.endHour)));
    if (stopSecond < minStart - 1e-6 || stopSecond > maxEnd + 1e-6) {
      throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${rulingId} 时刻不在所引事件时段内`, {
        details: { rulingId, stopHour },
      });
    }
  }
}

export function validateMobilizationRulings(
  state: CampaignState,
  rawRulings: MobilizationRulingInput[],
  events: RoundEventReference[],
  window: TimeWindow,
): MobilizationRulingRecord[] {
  const eventIndex = new Map(events.map((item) => [item.eventId, item]));
  const records: MobilizationRulingRecord[] = [];
  const seenIds = new Set<string>();
  rawRulings.forEach((raw, index) => {
    const rulingId =
      (typeof raw.rulingId === "string" && raw.rulingId.trim()) ||
      (typeof raw.id === "string" && raw.id.trim()) ||
      "";
    const effectiveId = rulingId || `mobilization-ruling-${index + 1}`;
    if (rulingId && seenIds.has(rulingId)) {
      throw new TrialError("INVALID_RULING", "summary", `动员裁定编号重复：${rulingId}`, {
        details: { rulingId },
      });
    }
    if (rulingId) seenIds.add(rulingId);
    const basis =
      (typeof raw.basis === "string" && raw.basis.trim()) ||
      (typeof raw.reason === "string" && raw.reason.trim()) ||
      "";
    if (!basis) {
      throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${effectiveId} 缺少依据`, {
        missing: [`mobilizationRulings.${effectiveId}.basis`],
      });
    }
    const explicitNodeIds = nodeIdList(raw);
    const unitIds = stringList(raw.unitIds);
    const unitNodes = unitIds.map((unitId) => {
      const unit = state.units[unitId];
      if (!unit) {
        throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${effectiveId} 引用未知单位 ${unitId}`, {
          missing: [`mobilizationRulings.${effectiveId}.unitIds.${unitId}`],
        });
      }
      return unit.formationNodeId;
    });
    const scopeNodeIds = [...new Set([...explicitNodeIds, ...unitNodes])];
    if (scopeNodeIds.length === 0) {
      throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${effectiveId} 缺少建制节点范围`, {
        missing: [`mobilizationRulings.${effectiveId}.nodeIds`],
      });
    }
    let side: Side | undefined;
    if (raw.side !== undefined) {
      if (typeof raw.side !== "string" || !isSide(raw.side)) {
        throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${effectiveId} 阵营无效`, {
          details: { rulingId: effectiveId },
        });
      }
      side = raw.side;
    }
    const treeNodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
    for (const nodeId of scopeNodeIds) {
      const node = treeNodes.get(nodeId);
      if (!node) {
        throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${effectiveId} 引用未知编制节点 ${nodeId}`, {
          missing: [`mobilizationRulings.${effectiveId}.nodeIds.${nodeId}`],
        });
      }
      const nodeSide = node.side ?? state.units[nodeId]?.side;
      if (side && nodeSide && nodeSide !== side) {
        throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${effectiveId} 参与方阵营不符`, {
          details: { rulingId: effectiveId, nodeId, side, nodeSide },
        });
      }
    }
    const eventIds = [
      ...new Set([
        ...stringList(raw.eventId),
        ...stringList(raw.eventIds),
        ...stringList(raw.eventRefs),
      ]),
    ];
    const kindText = `${raw.kind ?? ""} ${raw.type ?? ""} ${raw.action ?? ""} ${raw.participation ?? ""}`.toLowerCase();
    const isRearSupport = /rear|support|后方|支援/.test(kindText) && !/direct|front|一线|直接/.test(kindText);
    const rawStop = raw.directCombatHour ?? raw.stopHour;
    const stopHour =
      rawStop !== undefined
        ? rawStop
        : /stop|直接参战|一线|frontline|direct-combat/.test(kindText) && raw.effectiveHour !== undefined
          ? raw.effectiveHour
          : undefined;
    if (stopHour !== undefined && (typeof stopHour !== "number" || !Number.isFinite(stopHour))) {
      throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${effectiveId} 直接参战时刻无效`, {
        details: { rulingId: effectiveId },
      });
    }
    const effectiveStop = isRearSupport ? undefined : (stopHour as number | undefined);
    validateEventRefs(effectiveId, eventIds, eventIndex, window, effectiveStop);
    let reduction = parseReduction(raw.reduction);
    const severity =
      typeof raw.severity === "string" && raw.severity.trim() ? raw.severity.trim() : undefined;
    if (reduction === undefined && severity !== undefined) {
      reduction = severityToReduction(severity);
      if (reduction === undefined) {
        throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${effectiveId} 干扰等级无效`, {
          details: { rulingId: effectiveId, severity },
        });
      }
    }
    if (reduction !== undefined && (!Number.isFinite(reduction) || reduction < 0 || reduction > 1)) {
      throw new TrialError("INVALID_RULING", "summary", `动员裁定 ${effectiveId} 降幅必须介于 0 与 1`, {
        details: { rulingId: effectiveId, reduction },
      });
    }
    const mentionsInterference = /interfer|harass|infiltrat|artillery|air|missile|渗透|炮击|空袭|导弹|袭扰|干扰|reduce|降速/.test(kindText);
    if (effectiveStop === undefined && reduction === undefined) {
      if (isRearSupport) {
        reduction = 0;
      } else if (mentionsInterference) {
        throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${effectiveId} 缺少本轮降幅`, {
          missing: [`mobilizationRulings.${effectiveId}.reduction`],
        });
      } else {
        throw new TrialError("NEEDS_RULING", "summary", `动员裁定 ${effectiveId} 缺少直接参战时刻或本轮降幅`, {
          missing: [`mobilizationRulings.${effectiveId}.reduction`],
        });
      }
    }
    const expandedNodeIds = expandScopeToPlanNodes(state, scopeNodeIds);
    records.push({
      rulingId: effectiveId,
      nodeIds: expandedNodeIds,
      scopeNodeIds,
      eventIds,
      ...(effectiveStop !== undefined ? { stopHour: effectiveStop } : {}),
      ...(reduction !== undefined ? { reduction } : {}),
      ...(severity ? { severity } : {}),
      kind: effectiveStop !== undefined && reduction === undefined ? "stop" : "interference",
      basis: basis.slice(0, 500),
      ...(side ? { side } : {}),
      version: typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version > 0 ? raw.version : 1,
    });
  });
  return records;
}
