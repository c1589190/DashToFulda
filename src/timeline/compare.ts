import { readFormationCombatView } from "../deployment/combat-power.js";
import { pendingOrActivePowerRuling } from "../deployment/combat-power-ruling.js";
import { parseRoundHistory } from "../storage/campaign-store.js";
import { RuntimeError } from "../runtime/errors.js";
import { canonicalJson, digestOf } from "../storage/digest.js";
import type { CampaignState } from "../model/campaign.js";
import type { TrialEvent } from "../simulation/types.js";
import type { TimelineView } from "./store.js";
import { branchLineage, nodeStateForView } from "./store.js";
import type {
  CompareCategory,
  CompareInput,
  CompareItem,
  CompareResult,
  CompareSource,
  CompareSummary,
  ComparePreview,
  TimelineNodeRecord,
} from "./types.js";

interface Provenance {
  sources: CompareSource[];
  missingReasons: string[];
}

function provenanceNode(saveDir: string, node: TimelineNodeRecord): Provenance {
  const base: CompareSource = { nodeId: node.nodeId, kind: node.kind };
  if (node.kind === "correction") {
    const correction = node.correction;
    return {
      sources: [
        {
          ...base,
          ...(correction?.correctionId ? { correctionId: correction.correctionId } : {}),
          ...(correction?.reason ? { reason: correction.reason } : {}),
          ...(correction?.operator ? { operator: correction.operator.participantId } : {}),
        },
      ],
      missingReasons: correction ? [] : ["CORRECTION_RECORD_MISSING"],
    };
  }
  if (node.kind === "round") {
    if (!node.historyRef) {
      return { sources: [base], missingReasons: ["HISTORY_MISSING"] };
    }
    try {
      const history = parseRoundHistory(saveDir, node.historyRef);
      return {
        sources: [
          {
            ...base,
            historyDigest: history.digest,
            trialId: history.trialId,
          },
        ],
        missingReasons: [],
      };
    } catch {
      return { sources: [base], missingReasons: ["HISTORY_INVALID"] };
    }
  }
  return { sources: [base], missingReasons: [] };
}

function suffixAfterCommonAncestor(
  view: TimelineView,
  fromNode: TimelineNodeRecord,
  toNode: TimelineNodeRecord,
): { from: TimelineNodeRecord[]; to: TimelineNodeRecord[] } {
  const fromPath = provenancePath(view, fromNode.nodeId);
  const toPath = provenancePath(view, toNode.nodeId);
  let common = 0;
  while (
    common < fromPath.length &&
    common < toPath.length &&
    fromPath[common]!.nodeId === toPath[common]!.nodeId
  ) {
    common += 1;
  }
  return { from: fromPath.slice(common), to: toPath.slice(common) };
}

function provenancePath(view: TimelineView, nodeId: string): TimelineNodeRecord[] {
  const output: TimelineNodeRecord[] = [];
  const seen = new Set<string>();
  let cursor: string | null | undefined = nodeId;
  while (cursor) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    const node = view.nodes.get(cursor);
    if (!node) break;
    output.push(node);
    cursor = node.parentId;
  }
  return output.reverse();
}

function provenanceFromNodes(
  saveDir: string,
  nodes: TimelineNodeRecord[],
): Provenance {
  const sources: CompareSource[] = [];
  const missingReasons: string[] = [];
  for (const node of nodes) {
    const item = provenanceNode(saveDir, node);
    sources.push(...item.sources);
    missingReasons.push(...item.missingReasons);
  }
  return { sources, missingReasons: [...new Set(missingReasons)] };
}

function basisOf(sources: CompareSource[], missingReasons: string[]): CompareItem["basis"] {
  if (sources.length === 0) return "missing";
  if (missingReasons.length > 0 && sources.every((source) => source.kind === "opening")) {
    return "missing";
  }
  const kinds = new Set(sources.map((source) => source.kind));
  if (kinds.size > 1) return "mixed";
  if (kinds.has("correction")) return "correction";
  if (kinds.has("round")) return "round";
  if (kinds.has("opening")) return "opening";
  return "missing";
}

interface ItemContext {
  category: CompareCategory;
  objectType: string;
  objectId: string;
  field?: string;
  change: CompareItem["change"];
  before?: unknown;
  after?: unknown;
  from?: Provenance;
  to?: Provenance;
  affectedReports?: string[];
}

function makeItem(context: ItemContext): CompareItem {
  const chosen =
    context.change === "removed"
      ? context.from
      : context.to && context.to.sources.length > 0
        ? context.to
        : context.from;
  const sources = [...(chosen?.sources ?? [])];
  const reasons = [...(chosen?.missingReasons ?? [])];
  if (sources.length === 0) reasons.push("SOURCE_UNAVAILABLE");
  const id = [
    context.category,
    context.objectType,
    context.objectId,
    context.field ?? "",
  ].join(":");
  return {
    id,
    category: context.category,
    objectType: context.objectType,
    objectId: context.objectId,
    ...(context.field !== undefined ? { field: context.field } : {}),
    change: context.change,
    ...(context.before !== undefined ? { before: context.before } : {}),
    ...(context.after !== undefined ? { after: context.after } : {}),
    sources,
    basis: basisOf(sources, reasons),
    missingBasis: reasons.length > 0,
    missingBasisReasons: [...new Set(reasons)],
    ...(context.affectedReports?.length ? { affectedReports: context.affectedReports } : {}),
    locator: {
      category: context.category,
      objectType: context.objectType,
      objectId: context.objectId,
      ...(context.field !== undefined ? { field: context.field } : {}),
    },
  };
}

function sameValue(left: unknown, right: unknown): boolean {
  return canonicalJson(left ?? null) === canonicalJson(right ?? null);
}

function addFieldItem(
  items: CompareItem[],
  base: Omit<ItemContext, "change" | "before" | "after">,
  before: unknown,
  after: unknown,
): void {
  if (sameValue(before, after)) return;
  items.push(
    makeItem({
      ...base,
      change: before === undefined ? "added" : after === undefined ? "removed" : "changed",
      ...(before !== undefined ? { before } : {}),
      ...(after !== undefined ? { after } : {}),
    }),
  );
}

function compareUnits(
  items: CompareItem[],
  from: CampaignState,
  to: CampaignState,
  fromProv: Provenance,
  toProv: Provenance,
): void {
  const ids = [...new Set([...Object.keys(from.units), ...Object.keys(to.units)])].sort();
  for (const unitId of ids) {
    const before = from.units[unitId];
    const after = to.units[unitId];
    if (!before || !after) {
      items.push(
        makeItem({
          category: "unit",
          objectType: "unit",
          objectId: unitId,
          change: before ? "removed" : "added",
          ...(before ? { before: structuredClone(before) } : {}),
          ...(after ? { after: structuredClone(after) } : {}),
          from: fromProv,
          to: toProv,
        }),
      );
      continue;
    }
    const rawBefore = before as unknown as Record<string, unknown>;
    const rawAfter = after as unknown as Record<string, unknown>;
    for (const field of [
      "side",
      "formationNodeId",
      "location",
      "personnel",
      "morale",
      "baseCombatPower",
      "currentCombatPower",
    ] as const) {
      addFieldItem(
        items,
        { category: "unit", objectType: "unit", objectId: unitId, field, from: fromProv, to: toProv },
        rawBefore[field],
        rawAfter[field],
      );
    }
    const equipmentKeys = [
      ...new Set([...Object.keys(before.equipment ?? {}), ...Object.keys(after.equipment ?? {})]),
    ].sort();
    for (const model of equipmentKeys) {
      addFieldItem(
        items,
        {
          category: "unit",
          objectType: "unit",
          objectId: unitId,
          field: `equipment.${model}`,
          from: fromProv,
          to: toProv,
        },
        before.equipment?.[model],
        after.equipment?.[model],
      );
    }
    addFieldItem(
      items,
      {
        category: "unit",
        objectType: "unit",
        objectId: unitId,
        field: "losses.personnel",
        from: fromProv,
        to: toProv,
      },
      before.losses?.personnel ?? 0,
      after.losses?.personnel ?? 0,
    );
    const lossKeys = [
      ...new Set([
        ...Object.keys(before.losses?.equipment ?? {}),
        ...Object.keys(after.losses?.equipment ?? {}),
      ]),
    ].sort();
    for (const model of lossKeys) {
      addFieldItem(
        items,
        {
          category: "unit",
          objectType: "unit",
          objectId: unitId,
          field: `losses.equipment.${model}`,
          from: fromProv,
          to: toProv,
        },
        before.losses?.equipment?.[model],
        after.losses?.equipment?.[model],
      );
    }
  }
}

function compareLedgers(
  saveDir: string,
  items: CompareItem[],
  from: CampaignState,
  to: CampaignState,
  fromProv: Provenance,
  toProv: Provenance,
): void {
  const fromRecords = new Map((from.lossLedger?.records ?? []).map((record) => [record.id, record]));
  const toRecords = new Map((to.lossLedger?.records ?? []).map((record) => [record.id, record]));
  for (const id of [...new Set([...fromRecords.keys(), ...toRecords.keys()])].sort()) {
    const before = fromRecords.get(id);
    const after = toRecords.get(id);
    if (!before || !after || !sameValue(before, after)) {
      items.push(
        makeItem({
          category: "ledger",
          objectType: "lossRecord",
          objectId: id,
          change: !before ? "added" : !after ? "removed" : "changed",
          ...(before ? { before: structuredClone(before) } : {}),
          ...(after ? { after: structuredClone(after) } : {}),
          from: fromProv,
          to: toProv,
        }),
      );
    }
  }
  const fromDeployments = new Map((from.deployments?.entities ?? []).map((entity) => [entity.id, entity]));
  const toDeployments = new Map((to.deployments?.entities ?? []).map((entity) => [entity.id, entity]));
  if (from.deployments || to.deployments) {
    // 原始余额、分遣或规则改动也会影响自动战力；只有通路和位置变化时无需逐部署重算。
    const anchors = (state: CampaignState) => state.deployments?.entities.map(row => [row.id, row.formationNodeId]);
    const recalculate = (from.combatRules?.version === 'R2' || to.combatRules?.version === 'R2') &&
      (!sameValue(from.combatRules, to.combatRules) || !sameValue(from.formations, to.formations) ||
        !sameValue(from.lossLedger?.records, to.lossLedger?.records) || !sameValue(anchors(from), anchors(to)));
    for (const id of [...new Set([...fromDeployments.keys(), ...toDeployments.keys()])].sort()) {
      const beforeEntity = fromDeployments.get(id);
      const afterEntity = toDeployments.get(id);
      if (recalculate || from.combatPowerRulings?.some(row => row.deploymentId === id) || to.combatPowerRulings?.some(row => row.deploymentId === id)) {
        const power = (state: CampaignState) => {
          if (state.combatRules?.version !== "R2" || !state.deployments?.entities.some(row => row.id === id)) return undefined;
          try {
            const ruling = pendingOrActivePowerRuling(state, id);
            const view = readFormationCombatView(saveDir, state, id, { scope: "deployed" });
            return { ruling, ...(view.powerSelection ? { rules: view.powerSelection.rules, adopted: view.powerSelection.adopted } : { gaps: view.gaps }) };
          } catch {
            return { status: "needs-ruling" };
          }
        };
        addFieldItem(items, { category: "ledger", objectType: "deployment", objectId: id,
          field: "combatPower.selection", from: fromProv, to: toProv }, power(from), power(to));
      }
      let before = beforeEntity;
      let after = afterEntity;
      if (beforeEntity && afterEntity && (beforeEntity.readiness || afterEntity.readiness)) {
        const { readiness: previous, ...beforeDeployment } = beforeEntity;
        const { readiness: next, ...afterDeployment } = afterEntity;
        before = beforeDeployment;
        after = afterDeployment;
        for (const field of ["organization", "supply", "route", "override", "lastOverrideChange"] as const) {
          addFieldItem(items, { category: "ledger", objectType: "deployment", objectId: id,
            field: `readiness.${field}`, from: fromProv, to: toProv }, previous?.[field], next?.[field]);
        }
      }
      if (!before || !after || !sameValue(before, after)) {
        items.push(
          makeItem({
            category: "ledger",
            objectType: "deployment",
            objectId: id,
            change: !before ? "added" : !after ? "removed" : "changed",
            ...(before ? { before: structuredClone(before) } : {}),
            ...(after ? { after: structuredClone(after) } : {}),
            from: fromProv,
            to: toProv,
          }),
        );
      }
    }
  }
  addFieldItem(
    items,
    { category: "state", objectType: "state", objectId: "campaign", field: "hour", from: fromProv, to: toProv },
    from.hour,
    to.hour,
  );
  addFieldItem(
    items,
    { category: "state", objectType: "state", objectId: "campaign", field: "victory", from: fromProv, to: toProv },
    from.victory,
    to.victory,
  );
  addFieldItem(
    items,
    {
      category: "state",
      objectType: "state",
      objectId: "campaign",
      field: "r1.airSituation",
      from: fromProv,
      to: toProv,
    },
    from.r1?.airSituation,
    to.r1?.airSituation,
  );
}

function compareIntelligence(
  items: CompareItem[],
  from: CampaignState,
  to: CampaignState,
  fromProv: Provenance,
  toProv: Provenance,
): void {
  const latest = (state: CampaignState): Map<string, { status: string; version: number; id: string }> => {
    const output = new Map<string, { status: string; version: number; id: string }>();
    for (const report of state.intelligence?.reports ?? []) {
      const key = `${report.side}:${report.reportId}`;
      const existing = output.get(key);
      if (!existing || report.version > existing.version) {
        output.set(key, { status: report.status, version: report.version, id: report.id });
      }
    }
    return output;
  };
  const before = latest(from);
  const after = latest(to);
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const left = before.get(key);
    const right = after.get(key);
    if (sameValue(left, right)) continue;
    addFieldItem(
      items,
      {
        category: "state",
        objectType: "intelReport",
        objectId: key,
        field: "status",
        from: fromProv,
        to: toProv,
      },
      left ? { status: left.status, version: left.version, id: left.id } : undefined,
      right ? { status: right.status, version: right.version, id: right.id } : undefined,
    );
  }
}

function compareFacilities(
  items: CompareItem[],
  from: CampaignState,
  to: CampaignState,
  fromProv: Provenance,
  toProv: Provenance,
): void {
  const ids = [...new Set([...Object.keys(from.airbases), ...Object.keys(to.airbases)])].sort();
  for (const id of ids) {
    const before = from.airbases[id];
    const after = to.airbases[id];
    if (!before || !after) {
      items.push(
        makeItem({
          category: "facility",
          objectType: "airbase",
          objectId: id,
          change: before ? "removed" : "added",
          ...(before ? { before: structuredClone(before) } : {}),
          ...(after ? { after: structuredClone(after) } : {}),
          from: fromProv,
          to: toProv,
        }),
      );
      continue;
    }
    for (const field of ["status", "repairHoursRemaining", "mainBases", "location", "side"] as const) {
      addFieldItem(
        items,
        {
          category: "facility",
          objectType: "airbase",
          objectId: id,
          field,
          from: fromProv,
          to: toProv,
        },
        before[field],
        after[field],
      );
    }
  }
}

function eventKey(event: TrialEvent, index: number): string {
  const summary = event.summary ?? {};
  const id =
    summary.engagementId ??
    summary.contactEventId ??
    summary.airbaseId ??
    summary.unitId ??
    summary.shareId ??
    summary.id;
  return typeof id === "string" && id
    ? `${event.phase}:${event.type}:${id}`
    : `${event.phase}:${event.type}:${event.startHour}:${event.endHour}:${digestOf(summary).slice(0, 12)}:${index}`;
}

function collectRoundContent(
  saveDir: string,
  nodes: TimelineNodeRecord[],
): {
  events: Map<string, unknown>;
  reports: Map<string, { reportId: string; value: unknown }>;
  missing: string[];
} {
  const events = new Map<string, unknown>();
  const reports = new Map<string, { reportId: string; value: unknown }>();
  const missing: string[] = [];
  for (const node of nodes) {
    if (node.kind !== "round" || !node.historyRef) continue;
    try {
      const history = parseRoundHistory(saveDir, node.historyRef);
      (history.events ?? []).forEach((event, index) => {
        const key = eventKey(event, index);
        if (!events.has(key)) events.set(key, structuredClone(event));
      });
      for (const event of history.r1?.events ?? []) {
        const key = `r1:${event.eventId}:${event.type ?? "event"}`;
        events.set(key, structuredClone(event));
      }
      for (const report of history.r1?.reports ?? []) {
        const key = `${report.side}:${report.reportId}:${report.theater}`;
        reports.set(key, { reportId: report.reportId, value: structuredClone(report) });
      }
    } catch {
      missing.push("HISTORY_INVALID");
    }
  }
  return { events, reports, missing };
}

function compareContent(
  items: CompareItem[],
  saveDir: string,
  fromSuffix: TimelineNodeRecord[],
  toSuffix: TimelineNodeRecord[],
  fromProv: Provenance,
  toProv: Provenance,
): void {
  const before = collectRoundContent(saveDir, fromSuffix);
  const after = collectRoundContent(saveDir, toSuffix);
  const fromMissing = before.missing.length > 0 ? before.missing : fromProv.missingReasons;
  const toMissing = after.missing.length > 0 ? after.missing : toProv.missingReasons;
  for (const key of [...new Set([...before.events.keys(), ...after.events.keys()])].sort()) {
    const left = before.events.get(key);
    const right = after.events.get(key);
    if (left !== undefined && right !== undefined && sameValue(left, right)) continue;
    const item = makeItem({
      category: "event",
      objectType: "event",
      objectId: key,
      change: left === undefined ? "added" : right === undefined ? "removed" : "changed",
      ...(left !== undefined ? { before: left } : {}),
      ...(right !== undefined ? { after: right } : {}),
      from: { sources: fromProv.sources, missingReasons: fromMissing },
      to: { sources: toProv.sources, missingReasons: toMissing },
    });
    if (item.missingBasisReasons.some((reason) => reason.startsWith("HISTORY"))) {
      item.missingBasis = true;
    }
    items.push(item);
  }
  for (const key of [...new Set([...before.reports.keys(), ...after.reports.keys()])].sort()) {
    const left = before.reports.get(key);
    const right = after.reports.get(key);
    if (left && right && sameValue(left.value, right.value)) continue;
    const reportId = right?.reportId ?? left?.reportId;
    const item = makeItem({
      category: "report",
      objectType: "report",
      objectId: key,
      field: reportId,
      change: !left ? "added" : !right ? "removed" : "changed",
      ...(left ? { before: left.value } : {}),
      ...(right ? { after: right.value } : {}),
      from: { sources: fromProv.sources, missingReasons: fromMissing },
      to: { sources: toProv.sources, missingReasons: toMissing },
      ...(reportId ? { affectedReports: [reportId] } : {}),
    });
    if (item.missingBasisReasons.some((reason) => reason.startsWith("HISTORY"))) {
      item.missingBasis = true;
    }
    items.push(item);
  }
}

function sortItems(items: CompareItem[]): CompareItem[] {
  const order: Record<CompareCategory, number> = {
    unit: 0,
    ledger: 1,
    facility: 2,
    state: 3,
    event: 4,
    report: 5,
  };
  return items.sort(
    (a, b) =>
      order[a.category] - order[b.category] ||
      a.objectType.localeCompare(b.objectType) ||
      a.objectId.localeCompare(b.objectId) ||
      (a.field ?? "").localeCompare(b.field ?? "") ||
      a.id.localeCompare(b.id),
  );
}

function summarize(items: CompareItem[]): CompareSummary {
  return {
    unitsChanged: items.filter((item) => item.category === "unit").length,
    ledgersChanged: items.filter((item) => item.category === "ledger").length,
    facilitiesChanged: items.filter((item) => item.category === "facility").length,
    eventsChanged: items.filter((item) => item.category === "event").length,
    reportsAffected: new Set(
      items.flatMap((item) => item.affectedReports ?? []),
    ).size,
    totalItems: items.length,
    missingBasis: items.filter((item) => item.missingBasis).length,
  };
}

export function buildFullDiff(
  saveDir: string,
  view: TimelineView,
  fromNode: TimelineNodeRecord,
  toNode: TimelineNodeRecord,
  fromState: CampaignState,
  toState: CampaignState,
): { items: CompareItem[]; summary: CompareSummary; comparisonDigest: string } {
  const suffix = suffixAfterCommonAncestor(view, fromNode, toNode);
  const fromProv = provenanceFromNodes(saveDir, suffix.from.length ? suffix.from : [fromNode]);
  const toProv = provenanceFromNodes(saveDir, suffix.to.length ? suffix.to : [toNode]);
  const items: CompareItem[] = [];
  compareUnits(items, fromState, toState, fromProv, toProv);
  compareLedgers(saveDir, items, fromState, toState, fromProv, toProv);
  compareIntelligence(items, fromState, toState, fromProv, toProv);
  compareFacilities(items, fromState, toState, fromProv, toProv);
  compareContent(
    items,
    saveDir,
    suffix.from.length ? suffix.from : [fromNode],
    suffix.to.length ? suffix.to : [toNode],
    fromProv,
    toProv,
  );
  const sorted = sortItems(items);
  const summary = summarize(sorted);
  const comparisonDigest = digestOf({
    campaignId: view.campaignId,
    fromNodeId: fromNode.nodeId,
    toNodeId: toNode.nodeId,
    fromStateDigest: fromNode.stateDigest,
    toStateDigest: toNode.stateDigest,
    items: sorted,
  });
  return { items: sorted, summary, comparisonDigest };
}

export function diffStatesForPreview(
  saveDir: string,
  view: TimelineView,
  sourceNode: TimelineNodeRecord,
  before: CampaignState,
  after: CampaignState,
): ComparePreview {
  const fromProv = provenanceFromNodes(saveDir, [sourceNode]);
  const toProv: Provenance = {
    sources: [
      {
        nodeId: sourceNode.nodeId,
        kind: "correction",
        correctionId: "preview",
        reason: "更正预览",
      },
    ],
    missingReasons: [],
  };
  const items: CompareItem[] = [];
  compareUnits(items, before, after, fromProv, toProv);
  compareLedgers(saveDir, items, before, after, fromProv, toProv);
  compareIntelligence(items, before, after, fromProv, toProv);
  compareFacilities(items, before, after, fromProv, toProv);
  const sorted = sortItems(items);
  return { summary: summarize(sorted), items: sorted };
}

export function fullDiffForNodes(
  saveDir: string,
  view: TimelineView,
  fromNodeId: string,
  toNodeId: string,
): { items: CompareItem[]; summary: CompareSummary; comparisonDigest: string; fromNode: TimelineNodeRecord; toNode: TimelineNodeRecord } {
  const fromNode = view.nodes.get(fromNodeId);
  if (!fromNode) {
    throw new RuntimeError("UNKNOWN_NODE", "对比起点节点不存在", { nodeId: fromNodeId });
  }
  const toNode = view.nodes.get(toNodeId);
  if (!toNode) {
    throw new RuntimeError("UNKNOWN_NODE", "对比终点节点不存在", { nodeId: toNodeId });
  }
  const fromState = nodeStateForView(saveDir, view, fromNode);
  const toState = nodeStateForView(saveDir, view, toNode);
  const diff = buildFullDiff(saveDir, view, fromNode, toNode, fromState, toState);
  return { ...diff, fromNode, toNode };
}

export function comparePaginated(
  saveDir: string,
  view: TimelineView,
  input: CompareInput,
  limit: number,
  cursor?: string,
): CompareResult {
  const fromNode = view.nodes.get(input.fromNodeId);
  if (!fromNode) {
    throw new RuntimeError("UNKNOWN_NODE", "对比起点节点不存在", {
      nodeId: input.fromNodeId,
    });
  }
  const toNode = view.nodes.get(input.toNodeId);
  if (!toNode) {
    throw new RuntimeError("UNKNOWN_NODE", "对比终点节点不存在", {
      nodeId: input.toNodeId,
    });
  }
  const full = buildFullDiff(
    saveDir,
    view,
    fromNode,
    toNode,
    nodeStateForView(saveDir, view, fromNode),
    nodeStateForView(saveDir, view, toNode),
  );
  let items = full.items;
  if (input.category) items = items.filter((item) => item.category === input.category);
  if (input.objectType) items = items.filter((item) => item.objectType === input.objectType);
  if (input.objectId) items = items.filter((item) => item.objectId === input.objectId);
  if (input.field) items = items.filter((item) => item.field === input.field);
  let start = 0;
  if (cursor) {
    const index = items.findIndex((item) => item.id === cursor);
    if (index < 0) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "分页游标不存在", { cursor });
    }
    start = index + 1;
  }
  const pageItems = items.slice(start, start + limit);
  const hasMore = start + pageItems.length < items.length;
  return {
    campaignId: view.campaignId,
    from: {
      nodeId: fromNode.nodeId,
      hour: fromNode.hour,
      kind: fromNode.kind,
      stateDigest: fromNode.stateDigest,
    },
    to: {
      nodeId: toNode.nodeId,
      hour: toNode.hour,
      kind: toNode.kind,
      stateDigest: toNode.stateDigest,
    },
    comparisonDigest: full.comparisonDigest,
    summary: full.summary,
    items: pageItems,
    page: {
      limit,
      ...(hasMore ? { nextCursor: pageItems[pageItems.length - 1]!.id } : {}),
      hasMore,
      total: items.length,
    },
    counts: full.summary,
  };
}

void branchLineage;
void fullDiffForNodes;
