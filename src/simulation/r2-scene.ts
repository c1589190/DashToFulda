import { z } from "zod";
import { COMBAT_DIMENSIONS, type CombatVector } from "../formations/combat-definition.js";
import type { ArmorGroup, PenetrationGroup } from "../formations/combat-contribution.js";
import { ReadinessError } from "../readiness/model.js";
import { applyArmorMatch } from "./armor-match.js";

const coefficient = z.number().finite().min(0).max(100);
const terrain = z.enum(["plain", "city", "forest", "mountain", "river"]);
const row = z.tuple([coefficient, coefficient, coefficient, z.literal(0), coefficient, coefficient]);
export const r2SceneRules = z.strictObject({ schemaVersion: z.literal(1), basis: z.string().trim().min(1),
  scenes: z.record(terrain, z.strictObject({ attack: row, defense: row, meeting: row })),
  blockedFraction: z.number().finite().min(0).max(1),
});
export type R2SceneRules = z.infer<typeof r2SceneRules>;
type Scene = z.infer<typeof terrain>;
type Posture = "attack" | "defense" | "meeting";
export interface R2PowerWindow {
  fromSecond: number;
  toSecond: number;
  /** 来自战术核算：已按实际暴露和组织度调整，禁止再套一次战备。 */
  power: CombatVector;
  penetration: readonly PenetrationGroup[];
  facing: readonly ArmorGroup[];
  /** 来自独立空战结算的有效近援；不能同时编码进地面六维。 */
  support?: readonly { id: string; points: number }[];
  /** 已送达观察中能发挥的火力份额；只作用于该窗口的有效火力。 */
  observedFireFraction: number;
}

function invalid(): never { throw new ReadinessError("NEEDS_RULING", "有效出力时段、场景或支援凭据不匹配"); }

export interface SceneEvidence { fromSecond: number; toSecond: number; posture: Posture; hasArmorTarget: boolean; coverage: number; retained: number; observedFireFraction: number; antiArmor: number; matched: number }
function weightAt(scene: R2SceneRules["scenes"][Scene], posture: Posture,
  window: R2PowerWindow, blockedFraction: number, evidence?: SceneEvidence[]): number {
  const { power, observedFireFraction } = window;
  if (!Number.isFinite(observedFireFraction) || observedFireFraction < 0 || observedFireFraction > 1 ||
      COMBAT_DIMENSIONS.some(dim => !Number.isFinite(power[dim]) || power[dim] < 0)) return invalid();
  const hasTarget = window.facing.some(group => group.armor > 0 && group.quantity > 0);
  const available = window.penetration.reduce((sum, group) => sum + group.power, 0);
  if (!Number.isFinite(available) || window.penetration.some(group => !Number.isFinite(group.power) || group.power < 0) ||
      (hasTarget && available <= 0 && power.antiArmor > 0)) return invalid();
  const penetration = window.penetration.map(group => ({ ...group,
    power: available === 0 ? 0 : power.antiArmor * (group.power / available) }));
  const {output: matched, hasArmorTarget, coverage, retained} = applyArmorMatch(power, penetration, window.facing, blockedFraction);
  evidence?.push({fromSecond:window.fromSecond,toSecond:window.toSecond,posture,hasArmorTarget,coverage,retained,observedFireFraction,antiArmor:power.antiArmor,matched:matched.antiArmor});
  const performance = { ...matched, fireSupport: matched.fireSupport * observedFireFraction };
  const supportIds = new Set<string>();
  let result = 0;
  for (const item of window.support ?? []) {
    if (!item.id || supportIds.has(item.id) || !Number.isFinite(item.points) || item.points < 0) return invalid();
    supportIds.add(item.id);
    result += item.points;
  }
  for (const [index, dim] of COMBAT_DIMENSIONS.entries()) result += performance[dim] * scene[posture][index]!;
  if (!Number.isFinite(result)) return invalid();
  return result;
}

export function calculateR2SceneWeight(rules: R2SceneRules, input: {
  scene: Scene; posture: Posture; fromSecond: number; toSecond: number; windows: readonly R2PowerWindow[]; evidence?: SceneEvidence[];
}) {
  const scene = rules.scenes[input.scene];
  const { posture, fromSecond, toSecond } = input;
  if (!scene || !Object.hasOwn(scene, posture) || !Number.isSafeInteger(fromSecond) || !Number.isSafeInteger(toSecond) ||
      fromSecond < 0 || fromSecond >= toSecond) return invalid();
  let previous = fromSecond, weight = 0, exposureSeconds = 0;
  for (const window of [...input.windows].sort((a, b) => a.fromSecond - b.fromSecond)) {
    if (!Number.isSafeInteger(window.fromSecond) || !Number.isSafeInteger(window.toSecond) ||
        window.fromSecond < previous || window.toSecond > toSecond || window.fromSecond >= window.toSecond) return invalid();
    const duration = window.toSecond - window.fromSecond;
    exposureSeconds += duration;
    weight += weightAt(scene, posture, window, rules.blockedFraction, input.evidence) * (duration / (toSecond - fromSecond));
    previous = window.toSecond;
  }
  if (!Number.isFinite(weight)) return invalid();
  return { weight, exposureSeconds };
}
