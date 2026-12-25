import { addCombatVector, zeroCombatVector } from "../formations/combat-contribution.js";
import { ReadinessError } from "../readiness/model.js";
import type { TacticWindowReceipt } from "../tactics/settlement.js";
import { lockR2ContestDice, type R2DiceAnchor, type R2OriginalDice } from "./r2-draft-store.js";
import { selectR2Intensity, type R2IntensityFacts, type R2IntensityOverride, type R2IntensityRules } from "./r2-intensity.js";
import { classifyR2Contest, type R2ProbabilityRules } from "./r2-probability.js";
import { calculateR2SceneWeight, type R2PowerWindow, type R2SceneRules } from "./r2-scene.js";

type EvidenceWindow = Omit<R2PowerWindow, "power"> & { receipts: readonly TacticWindowReceipt[] };
type SceneWindow = Parameters<typeof calculateR2SceneWeight>[1];
type SideWindow = { posture: SceneWindow["posture"]; windows: readonly EvidenceWindow[] };

function powerWindow(engagementId: string, window: EvidenceWindow): R2PowerWindow {
  const power = zeroCombatVector();
  const deployments = new Set<string>();
  const { fromSecond, toSecond, receipts, ...rest } = window;
  const duration = toSecond - fromSecond;
  for (const receipt of receipts) {
    const { scope, reservedSeconds } = receipt;
    if (scope.engagementId !== engagementId || scope.fromSecond !== fromSecond || scope.toSecond !== toSecond ||
        !scope.deploymentId || deployments.has(scope.deploymentId) || !Number.isSafeInteger(reservedSeconds) ||
        reservedSeconds < 0 || reservedSeconds >= duration) {
      throw new ReadinessError("NEEDS_RULING", "交战窗口的战术回执范围冲突或重复投入");
    }
    deployments.add(scope.deploymentId);
    addCombatVector(power, receipt.result, 1 - reservedSeconds / duration);
  }
  return { ...rest, power, fromSecond, toSecond };
}

/** 仅供隔离试算。A/B 来自冻结行动，骰点和表随裁判回执返回。 */
export function evaluateR2Contest(saveDir: string, rules: { scene: R2SceneRules; probability: R2ProbabilityRules; intensity: R2IntensityRules },
  input: Omit<SceneWindow, "posture" | "windows"> & {
    anchor: R2DiceAnchor; exchangedFire: boolean; defending: boolean; a: SideWindow; b: SideWindow;
    intensity: Omit<R2IntensityFacts, "durationSeconds">; override?: R2IntensityOverride;
  }, draw?: () => number, inherited?: R2OriginalDice, reviewOnly = false) {
  if (!input.defending) return { status: "check-control" as const };
  if (!input.exchangedFire) return { status: "no-contest" as const };
  const { scene, fromSecond, toSecond, anchor } = input;
  const deploymentsA = new Set(input.a.windows.flatMap(row => row.receipts.map(receipt => receipt.scope.deploymentId)));
  if (input.b.windows.some(row => row.receipts.some(receipt => deploymentsA.has(receipt.scope.deploymentId))) ||
      input.a.windows.some(a => input.b.windows.some(b => a.fromSecond < b.toSecond && b.fromSecond < a.toSecond &&
        a.support?.some(item => b.support?.some(other => item.id === other.id))))) {
    throw new ReadinessError("NEEDS_RULING", "共同战果双方不能重复使用同一部署或近援份额");
  }
  const weight = (side: SideWindow) => calculateR2SceneWeight(rules.scene, { scene, fromSecond, toSecond, posture: side.posture,
    windows: side.windows.filter(row => row.receipts.some(receipt => receipt.exposedShares > 0))
      .map(row => powerWindow(anchor.engagementId, row)) });
  const a = weight(input.a), b = weight(input.b);
  const contest = classifyR2Contest({ exchangedFire: input.exchangedFire, defending: input.defending,
    aExposed: a.exposureSeconds > 0, bExposed: b.exposureSeconds > 0, a: a.weight, b: b.weight }, rules.probability);
  if (contest.status !== "contest") return { status: contest.status };
  const intensity = selectR2Intensity(rules.intensity, { ...input.intensity, durationSeconds: toSecond - fromSecond }, input.override);
  const dice = lockR2ContestDice(saveDir, anchor, contest.table, draw, inherited, reviewOnly);
  return { status: "contest" as const, intensity, dice, weights: [a, b] as const };
}
