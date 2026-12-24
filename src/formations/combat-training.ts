import type { FormationTree } from "./model.js";
import { validateFormationTree } from "./validate.js";
import { formationTrainingSchema, type FormationTraining } from "./combat-definition.js";

export interface MixedTraining {
  /** 未舍入的按人平均值；人数仍以 direct.personnel 为准。 */
  multiplier: number;
  basis: string;
}

export interface ResolvedFormationTraining {
  multiplier: number;
  source: "node" | "ancestor" | "scenario" | "replacements";
  sourceNodeId?: string;
  grade?: FormationTraining;
}

export function trainingMultiplier(training: FormationTraining): number {
  const grade = formationTrainingSchema.parse(training);
  return (100 * grade.level + grade.progress) / 100;
}

/** 从完整永久编制解析，直属补员的混合训练不传给下属。 */
export function resolveFormationTraining(tree: FormationTree, fallback?: FormationTraining): ReadonlyMap<string, ResolvedFormationTraining> {
  const nodes = validateFormationTree(tree);
  const grades = new Map<string, ResolvedFormationTraining | undefined>();
  const output = new Map<string, ResolvedFormationTraining>();
  const preset = fallback ? { source: "scenario" as const, multiplier: trainingMultiplier(fallback), grade: fallback } : undefined;
  function inherited(nodeId: string): ResolvedFormationTraining | undefined {
    if (grades.has(nodeId)) return grades.get(nodeId);
    const node = nodes.get(nodeId)!;
    let resolved: ResolvedFormationTraining | undefined;
    if (node.training !== undefined) resolved = { source: "node", sourceNodeId: nodeId, multiplier: trainingMultiplier(node.training), grade: node.training };
    else {
      const parent = node.parent_id ? inherited(node.parent_id) : preset;
      resolved = parent && parent.source !== "scenario" ? { ...parent, source: "ancestor" } : parent;
    }
    grades.set(nodeId, resolved);
    return resolved;
  }
  for (const node of nodes.values()) {
    if (node.mixedTraining !== undefined) {
      const value = node.mixedTraining;
      if (!value || !Number.isFinite(value.multiplier) || value.multiplier < 1 || value.multiplier > 4.99 ||
          typeof value.basis !== "string" || !value.basis.trim()) throw new Error("INVALID_FORMATION_TRAINING");
      output.set(node.id, { source: "replacements", sourceNodeId: node.id, multiplier: value.multiplier });
    } else {
      const resolved = inherited(node.id);
      if (resolved) output.set(node.id, structuredClone(resolved));
    }
  }
  return output;
}

/** 补员同时改变唯一直属人数与训练依据；不根据顶部编制或装备调整人数。 */
export function addTrainedPersonnel<T extends FormationTree>(tree: T, nodeId: string,
  replacements: { personnel: number; training: FormationTraining; basis: string }, fallback?: FormationTraining,
): T {
  const node = tree.nodes.find(item => item.id === nodeId);
  const quantity = node?.direct.personnel;
  const n = quantity?.value;
  if (!node || !quantity || !["known", "estimated"].includes(quantity.status) || n === undefined ||
      !Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(replacements.personnel) || replacements.personnel <= 0 ||
      !replacements.basis.trim() || !Number.isSafeInteger(n + replacements.personnel)) throw new Error("INVALID_PERSONNEL_REPLACEMENT");
  const previous = resolveFormationTraining(tree, fallback).get(nodeId);
  if (n > 0 && !previous) throw new Error("NEEDS_RULING：已有人员的训练无依据");
  const newcomers = trainingMultiplier(replacements.training);
  const incumbents = previous?.multiplier ?? newcomers;
  const total = n + replacements.personnel;
  const next = structuredClone(tree);
  const target = next.nodes.find(item => item.id === nodeId)!;
  target.direct.personnel.value = total;
  target.mixedTraining = {
    multiplier: incumbents + (newcomers - incumbents) * (replacements.personnel / total),
    basis: replacements.basis,
  };
  return next;
}
