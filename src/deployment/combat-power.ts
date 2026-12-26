import {
  addCombatVector, directCombatContribution, zeroCombatVector,
  type ArmorGroup, type CombatGap, type DirectCombatContribution, type PenetrationGroup,
} from "../formations/combat-contribution.js";
import { loadFormationCombatDefinitions, readFormationEquipmentCatalog, type CombatVector, type FormationCombatDefinitions } from "../formations/combat-definition.js";
import { resolveFormationTraining } from "../formations/combat-training.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import type { CombatRuleRef } from "../model/combat-rules.js";
import { collectSubtreeNodes } from "../formations/subtree.js";
import type { FormationDocument, FormationTree } from "../formations/model.js";
import { validateFormationTree, withFormationIndex } from "../formations/validate.js";
import { attributeCombatLosses } from "./combat-loss-attribution.js";
import { currentCombatPowerRuling, selectCombatPower, type CombatPowerRulingState } from "./combat-power-ruling.js";
import { ensureDeploymentDocument, findDeploymentEntity, includedNodeIdsForSubtree } from "./deployments.js";
import { DeploymentError, type DeploymentStateView } from "./types.js";
import { validateDeployments } from "./validate.js";

export interface FormationCombatView {
  scope: "deployed" | "permanent" | "ideal";
  nodeId: string;
  deploymentId?: string;
  contributions: DirectCombatContribution[];
  basePower?: CombatVector;
  trainedPower?: CombatVector;
  powerSelection?: ReturnType<typeof selectCombatPower>;
  armorGroups: Array<ArmorGroup & { nodeId: string }>;
  penetrationGroups: Array<PenetrationGroup & { nodeId: string }>;
  gaps: CombatGap[];
}
export interface CombatViewOptions {
  scope: FormationCombatView["scope"];
  catalog?: EquipmentCatalog;
  /** 由已校验的席位投影给出；不能用客户提交的列表替代授权。 */
  visibleNodeIds?: ReadonlySet<string>;
  equipmentPriority?: readonly string[];
}

/** 先解析完整永久编制，再按有效部署和获准节点裁剪。只读，不保存战力副本。 */
export function formationCombatView(state: DeploymentStateView & { formations: FormationDocument },
  id: string, definitions: FormationCombatDefinitions, options: CombatViewOptions,
): FormationCombatView {
  const tree = options.scope === "ideal" ? state.formations.ideal : state.formations;
  if (!tree) throw new DeploymentError("UNKNOWN_FORMATION_NODE", "无满编定义，不能用现员代替满编");
  return withFormationIndex(tree, () => project(tree, state, id, definitions, options));
}

// 键仅存活于一次同步只读编制遍历；同次遍历也要区分不同的剧本训练缺省值。
const trainingIndexes = new WeakMap<ReturnType<typeof validateFormationTree>, {
  level?: number; progress?: number; values: ReturnType<typeof resolveFormationTraining>;
}>();

function project(tree: FormationTree, state: DeploymentStateView, id: string,
  definitions: FormationCombatDefinitions, options: CombatViewOptions,
): FormationCombatView {
  const index = validateFormationTree(tree);
  const { level, progress } = definitions.defaultTraining ?? {};
  let cached = trainingIndexes.get(index);
  if (!cached || cached.level !== level || cached.progress !== progress) {
    cached = { level, progress, values: resolveFormationTraining(tree, definitions.defaultTraining) };
    trainingIndexes.set(index, cached);
  }
  const training = cached.values;
  const doc = state.deployments ?? ensureDeploymentDocument(state);
  const deployment = options.scope === "deployed" ? findDeploymentEntity(doc, id) : undefined;
  const nodeId = deployment?.formationNodeId ?? id;
  if (options.scope === "deployed") validateDeployments(tree, doc);
  const nodes = options.scope === "deployed" ? includedNodeIdsForSubtree(tree, doc, nodeId)
    : collectSubtreeNodes(tree, nodeId).map(node => node.id);
  // 聚合损失归属会试扣直属数量，仅此路径需要可写编制副本。
  const allocate = options.scope === "deployed" && state.lossLedger?.records.some(row => row.allocation === 'aggregate');
  const working = allocate ? new Map(tree.nodes.map(node => [node.id, structuredClone(node)])) : index;
  const unresolved = allocate ? attributeCombatLosses(state, doc, working, options.catalog) : new Map<string, CombatGap[]>();
  const contributions = nodes.filter(node => !options.visibleNodeIds || options.visibleNodeIds.has(node)).map(node => {
    const rating = directCombatContribution(working.get(node)!, definitions, {
      ...(options.catalog ? { catalog: options.catalog } : {}),
      ...(training.has(node) ? { training: structuredClone(training.get(node)!) } : {}),
      ...(options.equipmentPriority ? { equipmentPriority: options.equipmentPriority } : {}),
    });
    if (options.visibleNodeIds && rating.training?.sourceNodeId && !options.visibleNodeIds.has(rating.training.sourceNodeId)) {
      delete rating.training.sourceNodeId;
    }
    if (unresolved.has(node)) {
      rating.gaps.push(...unresolved.get(node)!);
      delete rating.basePower;
      delete rating.trainedPower;
      rating.armorGroups = [];
      rating.penetrationGroups = [];
    }
    return rating;
  });
  const summarize = (key: "basePower" | "trainedPower") => {
    if (!contributions.length || contributions.some(row => row[key] === undefined)) return undefined;
    const power = zeroCombatVector();
    for (const row of contributions) addCombatVector(power, row[key]!);
    return power;
  };
  const basePower = summarize("basePower");
  const trainedPower = summarize("trainedPower");
  return { scope: options.scope, nodeId, ...(deployment ? { deploymentId: deployment.id } : {}),
    contributions, ...(basePower ? { basePower } : {}), ...(trainedPower ? { trainedPower } : {}),
    armorGroups: contributions.flatMap(row => row.armorGroups.map(group => ({ ...group, nodeId: row.nodeId }))),
    penetrationGroups: contributions.flatMap(row => row.penetrationGroups.map(group => ({ ...group, nodeId: row.nodeId }))),
    gaps: contributions.flatMap(row => row.gaps),
  };
}

export function readFormationCombatView(saveDir: string,
  state: DeploymentStateView & { formations: FormationDocument; combatRules?: CombatRuleRef } & Partial<CombatPowerRulingState>,
  id: string, options: CombatViewOptions,
): FormationCombatView {
  if (!state.combatRules || state.combatRules.version !== "R2") throw new Error("RULES_REQUIRED：六维视图需要已锁定的 R2 规则清单");
  const catalog = options.catalog ?? readFormationEquipmentCatalog(saveDir, state.formations);
  const view = formationCombatView(state, id, loadFormationCombatDefinitions(saveDir, state.combatRules), { ...options, catalog });
  // 只有完整部署视图能展示全量主持裁定，不能套用到已裁剪的小计。
  if (options.scope !== "deployed" || options.visibleNodeIds || !view.trainedPower || !view.deploymentId || state.hour === undefined) return view;
  const ruling = currentCombatPowerRuling({ ...state, hour: state.hour }, view.deploymentId);
  return { ...view, powerSelection: selectCombatPower(view.trainedPower, ruling?.engagementId ? undefined : ruling) };
}
