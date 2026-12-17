import type { EquipmentCatalog } from "../formations/equipment.js";
import { echelonInfo } from "../formations/echelon.js";
import { summarizeNode, summarizeNodeIds } from "../formations/summary.js";
import { validateFormationTree } from "../formations/validate.js";
import type {
  FormationDocument,
  FormationNode,
  FormationSource,
  FormationTree,
  NodeSummary,
} from "../formations/model.js";
import {
  currentOperationalStrength,
  permanentFormationStrength,
} from "../deployment/strength.js";
import { ensureDeploymentDocument, effectiveDeploymentForNode } from "../deployment/deployments.js";
import type { DeploymentStateView } from "../deployment/types.js";
import type { Side } from "../model/types.js";
import type { Logger } from "../logging/logger.js";
import { renderMilitarySymbol, type RenderedSymbol } from "./symbols.js";
import {
  toStrength,
  type ViewStrength,
} from "./view-strength.js";

export type { ViewQuantity, ViewEquipmentQuantity, ViewStrength } from "./view-strength.js";

export interface ViewDeploymentRef {
  id: string;
  name: string;
  kind: string;
  inherited: boolean;
  location: { lon: number; lat: number };
  isHeadquarters: boolean;
}

export interface OrbatViewNode {
  id: string;
  parentId: string | null;
  childIds: string[];
  name: string;
  shortName?: string;
  callsign?: string;
  side: Side;
  country?: string;
  system?: string;
  echelon: { id: string; label: string; symbol: string; code: string };
  branch?: string;
  type?: string;
  symbolKey: string;
  sidc: string | null;
  symbolFallback?: string;
  layoutHint: "h" | "v";
  templateId?: string;
  source?: FormationSource;
  direct: ViewStrength;
  permanent: ViewStrength;
  operational: ViewStrength;
  standard?: ViewStrength;
  deployment?: ViewDeploymentRef;
}

export interface OrbatViewSymbol {
  viewBox: string;
  inner: string;
}

export interface OrbatViewData {
  schemaVersion: 1;
  documentId: string;
  rootId: string;
  title: string;
  notice?: string;
  synthetic?: boolean;
  meta: {
    nodeCount: number;
    maxDepth: number;
    personnel: number;
    personnelComplete: boolean;
    equipmentKinds: number;
    equipmentTotal: number;
    byEchelon: Record<string, number>;
  };
  nodes: Record<string, OrbatViewNode>;
  symbols: Record<string, OrbatViewSymbol>;
}

function viewTreeDepth(tree: FormationTree, rootId: string): number {
  const nodes = validateFormationTree(tree);
  const children = new Map<string, string[]>();
  for (const node of tree.nodes) {
    if (node.parent_id) {
      const list = children.get(node.parent_id) ?? [];
      list.push(node.id);
      children.set(node.parent_id, list);
    }
  }
  let maxDepth = 0;
  const stack: Array<[string, number]> = [[rootId, 0]];
  while (stack.length) {
    const [id, depth] = stack.pop()!;
    maxDepth = Math.max(maxDepth, depth);
    if (!nodes.has(id)) continue;
    for (const child of children.get(id) ?? []) stack.push([child, depth + 1]);
  }
  return maxDepth;
}

export interface BuildOrbatViewDataOptions {
  catalog?: EquipmentCatalog;
  state?: DeploymentStateView;
  title?: string;
  logger?: Logger;
}

export function buildOrbatViewData(
  document: FormationDocument,
  options: BuildOrbatViewDataOptions = {},
): OrbatViewData {
  const started = performance.now();
  try {
    const nodesMap = validateFormationTree(document);
    const children = new Map<string, string[]>();
    for (const node of document.nodes) {
      if (node.parent_id) {
        const list = children.get(node.parent_id) ?? [];
        list.push(node.id);
        children.set(node.parent_id, list);
      }
    }
    const state: DeploymentStateView = options.state ?? { formations: document };
    const ideal = document.ideal;
    const deploymentDoc = state.deployments
      ? ensureDeploymentDocument(state)
      : state.units
        ? ensureDeploymentDocument(state)
        : undefined;
    const symbols: Record<string, OrbatViewSymbol> = {};
    const viewNodes: Record<string, OrbatViewNode> = {};
    let maxDepth = 0;
    const byEchelon: Record<string, number> = {};
    let fallbackNodes = 0;
    for (const node of document.nodes) {
      const echelon = echelonInfo(node.echelon);
      const rendered: RenderedSymbol = renderMilitarySymbol(node);
      if (!symbols[rendered.key]) {
        symbols[rendered.key] = { viewBox: rendered.viewBox, inner: rendered.inner };
      }
      if (rendered.fallback) fallbackNodes += 1;
      const direct = summarizeNodeIds(document, [node.id], { ...(options.catalog ? { catalog: options.catalog } : {}) });
      const permanent = permanentFormationStrength(state, node.id, {
        ...(options.catalog ? { catalog: options.catalog } : {}),
      });
      const operational = currentOperationalStrength(state, node.id, {
        ...(options.catalog ? { catalog: options.catalog } : {}),
      });
      const standard = ideal?.nodes.some((item) => item.id === node.id)
        ? summarizeNode(ideal, node.id, { ...(options.catalog ? { catalog: options.catalog } : {}) })
        : undefined;
      const effectiveDeployment = deploymentDoc
        ? effectiveDeploymentForNode(document, deploymentDoc, node.id)
        : null;
      const deployment: ViewDeploymentRef | undefined = effectiveDeployment
        ? {
            id: effectiveDeployment.deployment.id,
            name: effectiveDeployment.deployment.name,
            kind: effectiveDeployment.deployment.kind,
            inherited: effectiveDeployment.inherited,
            location: { ...effectiveDeployment.deployment.location },
            isHeadquarters: effectiveDeployment.deployment.kind === "headquarters",
          }
        : undefined;
      const echelonId = echelon?.id ?? node.echelon ?? "unknown";
      const depth = (() => {
        let value = 0;
        let cursor: string | null = node.parent_id;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          value += 1;
          cursor = nodesMap.get(cursor)?.parent_id ?? null;
        }
        return value;
      })();
      maxDepth = Math.max(maxDepth, depth);
      byEchelon[echelonId] = (byEchelon[echelonId] ?? 0) + 1;
      viewNodes[node.id] = {
        id: node.id,
        parentId: node.parent_id,
        childIds: children.get(node.id) ?? [],
        name: node.name ?? node.id,
        ...(node.short_name ? { shortName: node.short_name } : {}),
        ...(node.callsign ? { callsign: node.callsign } : {}),
        side: node.side ?? "blue",
        ...(node.country ? { country: node.country } : {}),
        ...(node.system ? { system: node.system } : {}),
        echelon: {
          id: echelonId,
          label: echelon?.label ?? "未知层级",
          symbol: echelon?.symbol ?? "?",
          code: echelon?.code ?? "-",
        },
        ...(node.branch ? { branch: node.branch } : {}),
        ...(node.type ? { type: node.type } : {}),
        symbolKey: rendered.key,
        sidc: rendered.sidc,
        ...(rendered.fallback ? { symbolFallback: rendered.fallback } : {}),
        layoutHint: node.layout ?? (echelon?.verticalDefault ? "v" : "h"),
        ...(node.template_id ? { templateId: node.template_id } : {}),
        ...(node.source ? { source: structuredClone(node.source) } : {}),
        direct: toStrength(direct, options.catalog, true),
        permanent: toStrength(permanent, options.catalog, false),
        operational: toStrength(operational, options.catalog, false),
        ...(standard ? { standard: toStrength(standard, options.catalog, false) } : {}),
        ...(deployment ? { deployment } : {}),
      };
    }
    const rootSummary = summarizeNode(document, document.root_id, {
      ...(options.catalog ? { catalog: options.catalog } : {}),
    });
    const title =
      options.title ??
      (typeof document.metadata?.title === "string" ? document.metadata.title : undefined) ??
      document.documentId ??
      "军事编制图";
    if (fallbackNodes > 0) {
      options.logger?.warn("orbat.render_failed", {
        operation: "orbat",
        result: "failed",
        errorCode: "SYMBOL_RENDER_FAILED",
        durationMs: performance.now() - started,
        counts: { fallbackNodes, nodes: document.nodes.length },
      });
    }
    return {
      schemaVersion: 1,
      documentId: document.documentId ?? document.root_id,
      rootId: document.root_id,
      title,
      ...(typeof document.metadata?.notice === "string" ? { notice: document.metadata.notice } : {}),
      ...(document.metadata?.synthetic === true ? { synthetic: true } : {}),
      meta: {
        nodeCount: document.nodes.length,
        maxDepth: viewTreeDepth(document, document.root_id),
        personnel: rootSummary.personnel.total,
        personnelComplete: rootSummary.personnel.complete,
        equipmentKinds: Object.keys(rootSummary.equipment).length,
        equipmentTotal: Object.values(rootSummary.equipment).reduce((sum, item) => sum + item.total, 0),
        byEchelon: Object.fromEntries(Object.entries(byEchelon).sort()),
      },
      nodes: viewNodes,
      symbols,
    };
  } catch (error) {
    options.logger?.error("orbat.render_failed", {
      operation: "orbat",
      result: "failed",
      errorCode: "RENDER_FAILED",
      durationMs: performance.now() - started,
      counts: { nodes: document?.nodes?.length ?? 0 },
    });
    throw error;
  }
}

export function buildOrbatViewDataFromTree(
  tree: FormationTree,
  options: Omit<BuildOrbatViewDataOptions, "state"> & { state?: DeploymentStateView } = {},
): OrbatViewData {
  return buildOrbatViewData(tree as FormationDocument, options);
}
