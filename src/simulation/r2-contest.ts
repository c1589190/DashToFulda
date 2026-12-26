import { z } from "zod";
import { addCombatVector, zeroCombatVector } from "../formations/combat-contribution.js";
import { ReadinessError } from "../readiness/model.js";
import type { TacticWindowReceipt } from "../tactics/settlement.js";
import { lockR2ContestDice, type R2ContestRuling, type R2DiceAnchor, type R2OriginalDice, type R2ParameterRevision } from "./r2-draft-store.js";
import { selectR2Intensity, type R2IntensityFacts, type R2IntensityOverride, type R2IntensityRules } from "./r2-intensity.js";
import { buildR2ProbabilityTable, classifyR2Contest, type R2ProbabilityRules } from "./r2-probability.js";
import { calculateR2SceneWeight, type R2PowerWindow, type R2SceneRules } from "./r2-scene.js";

const weight = z.number().finite().positive();
const weightRulingSchema = z.strictObject({ a: weight.optional(), b: weight.optional(), basis: z.string().max(1000).regex(/\S/),
  refereeId: z.string().max(200).regex(/\S/), decidedAt: z.iso.datetime() }).refine(row => row.a !== undefined || row.b !== undefined);
export type R2WeightRuling = z.infer<typeof weightRulingSchema>;

type EvidenceWindow = Omit<R2PowerWindow, "power"> & { opponents?:readonly string[]; receipts: readonly TacticWindowReceipt[]; exposedArmor?: R2PowerWindow["facing"] };
type SceneWindow = Parameters<typeof calculateR2SceneWeight>[1];
type SideWindow = { posture: SceneWindow["posture"]; windows: readonly EvidenceWindow[] };

function powerWindow(engagementId: string, window: EvidenceWindow): R2PowerWindow {
  const power = zeroCombatVector();
  const deployments = new Set<string>();
  const { fromSecond, toSecond, receipts, exposedArmor: _armor, ...rest } = window;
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
    intensity: Omit<R2IntensityFacts, "durationSeconds">; override?: R2IntensityOverride; ruling?: R2ContestRuling; weightRuling?: R2WeightRuling;
    grouped?: boolean; parameterRevision?: R2ParameterRevision; intensitySeconds?:number;
  }, draw?: import('./interactive-dice.js').DiceDraw, inherited?: R2OriginalDice, reviewOnly = false) {
  if (!input.defending) return { status: "check-control" as const };
  if (!input.exchangedFire) return { status: "no-contest" as const };
  const { scene, fromSecond, toSecond, anchor } = input;
  const deploymentsA = new Set(input.a.windows.flatMap(row => row.receipts.map(receipt => receipt.scope.deploymentId)));
  if (input.b.windows.some(row => row.receipts.some(receipt => deploymentsA.has(receipt.scope.deploymentId))) ||
      input.a.windows.some(a => input.b.windows.some(b => a.fromSecond < b.toSecond && b.fromSecond < a.toSecond &&
        a.support?.some(item => b.support?.some(other => item.id === other.id))))) {
    throw new ReadinessError("NEEDS_RULING", "共同战果双方不能重复使用同一部署或近援份额");
  }
  const evidence: import('./r2-scene.js').SceneEvidence[] = [];
  const weight = (side: SideWindow) => calculateR2SceneWeight(rules.scene, { scene, evidence, fromSecond, toSecond, posture: side.posture,
    windows: side.windows.filter(row => row.receipts.some(receipt => receipt.exposedShares > 0))
      .map(row => powerWindow(anchor.engagementId, row)) });
  const grouped = (side: SideWindow, opponent: SideWindow) => {
    const whole = side.windows.map(evidence => ({ evidence, power: powerWindow(anchor.engagementId, evidence) }));
    const cuts = [...new Set([...side.windows, ...opponent.windows].flatMap(row => [row.fromSecond, row.toSecond]))].sort((x, y) => x - y);
    const occupied = new Map<string, number>();
    for (const { evidence } of [...whole].sort((x, y) => x.evidence.fromSecond - y.evidence.fromSecond)) for (const { scope } of evidence.receipts) {
      if (evidence.fromSecond < (occupied.get(scope.deploymentId) ?? fromSecond) || evidence.toSecond > toSecond) {
        throw new ReadinessError("NEEDS_RULING", "R2_FRONTAGE_OVERLAP");
      }
      occupied.set(scope.deploymentId, evidence.toSecond);
    }
    let exposureSeconds = 0, total = 0;
    for (const [i, start] of cuts.slice(0, -1).entries()) {
      const end = cuts[i + 1]!;
      const active = whole.filter(row => row.power.fromSecond <= start && start < row.power.toSecond);
      const enemies = opponent.windows.filter(row => row.fromSecond <= start && start < row.toSecond);
      if (!active.length || !enemies.length) continue;
      exposureSeconds += end - start;
      for (const row of active) {
        const allowed=row.evidence.opponents;
        const facing=enemies.filter(e=>!allowed || e.receipts.some(r=>allowed.includes(r.scope.deploymentId))).flatMap(e=>e.exposedArmor??[]);
        total += calculateR2SceneWeight(rules.scene, { scene, evidence, fromSecond, toSecond, posture: side.posture,
          windows: [{ ...row.power, fromSecond: start, toSecond: end, facing }] }).weight;
      }
    }
    return { weight: total, exposureSeconds };
  };
  const a = input.grouped ? grouped(input.a, input.b) : weight(input.a);
  const b = input.grouped ? grouped(input.b, input.a) : weight(input.b);
  const contest = classifyR2Contest({ exchangedFire: input.exchangedFire, defending: input.defending,
    aExposed: a.exposureSeconds > 0, bExposed: b.exposureSeconds > 0, a: a.weight, b: b.weight }, rules.probability);
  if (contest.status !== "contest") return { status: contest.status };
  const intensity = selectR2Intensity(rules.intensity, { ...input.intensity, durationSeconds: input.intensitySeconds ?? toSecond - fromSecond }, input.override);
  const selected = weightRulingSchema.optional().safeParse(input.weightRuling);
  if (!selected.success) throw new ReadinessError("NEEDS_RULING", "指定交战权重或裁定来源无效");
  const adopted = { a: selected.data?.a ?? a.weight, b: selected.data?.b ?? b.weight };
  const table = selected.data ? buildR2ProbabilityTable(adopted.a, adopted.b, rules.probability) : contest.table;
  const dice = lockR2ContestDice(saveDir, anchor, table, draw, inherited, reviewOnly, input.ruling, input.ruling ? undefined : input.parameterRevision);
  return { status: "contest" as const, intensity, dice, evidence, weights: [a, b] as const,
    weightSelection: { rules: { a: a.weight, b: b.weight }, adopted, ruling: selected.data } };
}
