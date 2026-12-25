import { z } from "zod";
import { ensureDeploymentDocument, findDeploymentEntity } from "../deployment/deployments.js";
import { applyR2SharedLossBatch } from "../deployment/r2-shared-loss.js";
import { COMBAT_DIMENSIONS, loadFormationCombatDefinitions } from "../formations/combat-definition.js";
import { commitmentPlanner } from "./r2-commitment.js";
import { isolatedOperations, reviewIsolatedContact, verifyContactSequence } from "./r2-isolated-operations.js";
import { ROUND_HOURS } from "./trial.js";
import { reassessLane, resumeWithdrawals } from "./r2-isolated-routes.js";
import type { CampaignState } from "../model/campaign.js";
import type { SeatId } from "../model/types.js";
import { verifyFrozenOrders } from "../orders/freeze.js";
import type { FrozenOrders } from "../orders/types.js";
import { advanceReadiness } from "../readiness/advance.js";
import { readinessSecond, ReadinessError, type OperationalReadiness, type ReadinessIntensity } from "../readiness/model.js";
import { parseReadinessRules, type ReadinessRules } from "../readiness/rules.js";
import { loadCombatManifest } from "../storage/combat-resources.js";
import { digestOf } from "../storage/digest.js";
import { resolveFrozenTactic } from "../tactics/binding.js";
import { parseTacticRules } from "../tactics/rules.js";
import { settleTacticWindow } from "../tactics/settlement.js";
import { applyR2Aftermath, type R2AftermathInput, type R2AftermathSide } from "./r2-aftermath.js";
import { evaluateR2Contest } from "./r2-contest.js";
import type { R2OriginalDice } from "./r2-draft-store.js";
import { assertR2ExposureExclusive } from "./r2-frontage.js";
import { r2IntensityRules, selectR2Intensity, type R2IntensityFacts } from "./r2-intensity.js";
import { rawR2LossBudget, r2EffectBudget, r2EffectRules } from "./r2-loss-budget.js";
import { r2ProbabilityRules } from "./r2-probability.js";
import { r2SceneRules } from "./r2-scene.js";

const legacy = z.strictObject({ scene: r2SceneRules, probability: r2ProbabilityRules, intensity: r2IntensityRules });
const dynamic = z.union([legacy.extend({ schemaVersion: z.literal(2), effects: r2EffectRules }), legacy]);
type SideInput = Pick<R2AftermathSide, "deploymentId" | "actionId"> & { seat: SeatId; evidence: { observedFireFraction: number } };
export interface R2IsolatedEncounter {
  id: string;
  contact: R2AftermathInput["contact"];
  fire: { basisRef: string; knownSecond: number; separation?: { basisRef: string; atSecond: number } };
  scene: Parameters<typeof evaluateR2Contest>[2]["scene"];
  intensity: Pick<R2IntensityFacts, "intent">;
  a: SideInput;
  b: SideInput;
  objectives?: R2AftermathInput["objectives"];
  delay?: R2AftermathInput["delay"];
}
function invalid(message: string): never { throw new ReadinessError("NEEDS_RULING", message); }

function advance(state: OperationalReadiness, rules: ReadinessRules, end: number, id: string,
  fight?: { intensity: ReadinessIntensity; action: "attack" | "defend" }) {
  if (state.settledSecond === end) return state;
  if (state.settledSecond > end) return invalid("交战窗口与已完成活动重叠");
  const result = advanceReadiness(state, rules, { id, fromSecond: state.settledSecond, toSecond: end,
    activity: fight ? "engage" : "hold", ...fight });
  if (result.status !== "completed") return invalid("战备只能支撑较短窗口，请重新核对实际执行时段");
  return result.state;
}

/** 合成验收编排；复用冻结原令与工作副本。只写隔离工作区骰稿，绝不写正式指针。 */
function computeRound(saveDir: string, opening: CampaignState, frozen: FrozenOrders, closingHour: number,
  encounters: readonly R2IsolatedEncounter[], draw: (() => number) | undefined, originals: ReadonlyMap<string, R2OriginalDice | undefined>, reviewOnly: boolean) {
  const binding = opening.combatRules;
  if (binding?.version !== "R2") return invalid("此入口只接受锁定 R2 的独立合成局");
  const manifest = loadCombatManifest(saveDir, binding);
  if (!manifest.synthetic) return invalid("此入口只接受锁定 R2 的独立合成局");
  const [start, end] = [readinessSecond(opening.hour), readinessSecond(closingHour)];
  verifyFrozenOrders(frozen);
  if (closingHour !== opening.hour + ROUND_HOURS || start >= end || frozen.turn !== opening.hour || frozen.campaignId !== opening.campaignId) return invalid("冻结原令与合成期初不一致");
  const parsed = dynamic.safeParse(manifest.rules.dynamicGround);
  if (!parsed.success) return invalid("请核对动态战果规则版本、五档损率和组织度镜像");
  const effectRules = "effects" in parsed.data ? parsed.data.effects : undefined;
  const definitions = loadFormationCombatDefinitions(saveDir, binding);
  const ready = parseReadinessRules(manifest.rules.readiness);
  const tacticRules = parseTacticRules(manifest.rules.tactics);
  const openingDigest = digestOf(opening);
  const receipts = [];
  const operations = isolatedOperations(manifest.rules.isolatedOperations, opening, frozen, closingHour);
  const resumed = resumeWithdrawals(structuredClone(opening), frozen, ready, operations.lanes, end);
  let working = resumed.state;
  for (const event of verifyContactSequence(encounters, start, end)) {
    const contact = { fromSecond: event.contact.fromSecond, toSecond: event.contact.toSecond };
    const facts = { intent: event.intensity.intent, reinforcements: 0, exposedFraction: 1 };
    const level = () => selectR2Intensity(parsed.data.intensity, { ...facts, durationSeconds: contact.toSecond - contact.fromSecond }).level;
    const document = ensureDeploymentDocument(working);
    const prepare = (side: SideInput, actionKind: "attack" | "defend") => {
      const entity = findDeploymentEntity(document, side.deploymentId);
      const decision = frozen.decisions[side.seat];
      const action = decision?.actions?.find(row => row.actionId === side.actionId);
      const targets = action?.targetUnitIds ?? (action?.targetUnit ? [action.targetUnit] : decision?.units ?? []);
      if (!entity?.readiness || !action || !targets.includes(entity.formationNodeId) || !decision.units.includes(entity.formationNodeId) ||
          !side.seat.startsWith(`${entity.side}:`) || entity.id !== side.deploymentId) return invalid("实际出力缺少冻结事项与匹配的部署窗口");
      if ("tactics" in side || "losses" in side || Object.keys(side.evidence).some(key => key !== "observedFireFraction")) {
        return invalid("战力、装甲及损失须由编制派生，外部支援缺少任务核销凭据");
      }
      if ("authorized" in side || "route" in side) return invalid("缺少已核验的原令后续机动及可达路线");
      const execution = operations.execute(side.seat, entity, action.actionId, contact);
      const scope = { deploymentId: entity.id, engagementId: event.id, fromSecond: contact.fromSecond, toSecond: contact.toSecond };
      const key = digestOf([event.id, side.actionId]);
      const atContact = advance(entity.readiness, ready, contact.fromSecond, `hold:${key}`);
      const card = resolveFrozenTactic(saveDir, action.parameters?.tacticBinding, tacticRules, { campaignId: opening.campaignId, seat: side.seat })?.card ??
        tacticRules.presets.get("balanced")!;
      const plan = commitmentPlanner({ ...working, deployments: document }, definitions, entity.side, scope);
      const chosen = plan(card);
      const alternatives = { balanced: plan(tacticRules.presets.get("balanced")!), preserve: plan(tacticRules.presets.get("preserve")!) };
      const coefficients = parsed.data.scene.scenes[event.scene][actionKind === "attack" ? "attack" : "defense"];
      const inactive = COMBAT_DIMENSIONS.filter((dim, index) => !coefficients[index] || (dim === "fireSupport" && !side.evidence.observedFireFraction));
      return (intensity: ReadinessIntensity, targetArmor: number) => {
        // 首轮预览暂不排除反装甲；后续以对方实际暴露的最低护甲和己方原方案穿甲能力检查。
        const antiArmor = targetArmor < Infinity && (parsed.data.scene.blockedFraction < 1 ||
          chosen.penetration.some(group => group.power > 0 && group.penetration >= targetArmor));
        const tactic = settleTacticWindow(atContact, ready, tacticRules, card, { scope, actionId: side.actionId,
          inactive: antiArmor ? inactive : [...inactive, "antiArmor"],
          pools: chosen.actualPools, chosen, alternatives, intensity });
        const effective = tactic.receipt.fallback ? alternatives[tactic.receipt.fallback.preset] : chosen;
        if (!tactic.receipt.exposedShares) return invalid("实际投入为零，不能进入交战核损");
        const commit = () => {
          entity.readiness = advance(tactic.state, ready, contact.toSecond, `engage:${key}`, { intensity, action: actionKind });
        };
        return { ...execution, atContact, effective, commit, window: { ...scope, support: execution.support,
          observedFireFraction: side.evidence.observedFireFraction, penetration: effective.penetration, receipts: [tactic.receipt] } };
      };
    };
    const attack = prepare(event.a, "attack"), defend = prepare(event.b, "defend");
    // 回退可能改变实际装甲目标和烈度。先求双方一致的投入方案，工作副本不核销。
    const preview = () => {
      let armorA = 0, armorB = 0;
      const seen = new Set<string>();
      for (;;) {
        const intensity = level(), key = `${intensity}:${armorA}:${armorB}`;
        if (seen.has(key)) return invalid("装甲对位、投入与烈度回退冲突，请复核战术条件");
        seen.add(key);
        const a = attack(intensity, armorB), b = defend(intensity, armorA);
        facts.exposedFraction = (a.window.receipts[0]!.exposedShares + b.window.receipts[0]!.exposedShares) /
          (a.effective.capacity + b.effective.capacity);
        const minimum = (party: typeof a) => party.effective.armor.reduce((min, group) =>
          group.armor > 0 && group.quantity > 0 ? Math.min(min, group.armor) : min, Infinity);
        const nextA = minimum(a), nextB = minimum(b);
        if (intensity === level() && armorA === nextA && armorB === nextB) return { a, b };
        armorA = nextA; armorB = nextB;
      }
    };
    const { a, b } = preview();
    assertR2ExposureExclusive([...a.effective.exposure, ...b.effective.exposure]);
    const episode = reviewIsolatedContact(contact, a, b, ready, event.fire);
    a.commit(); b.commit();
    const evaluated = evaluateR2Contest(saveDir, parsed.data, { ...contact, scene: event.scene,
      anchor: { campaignId: opening.campaignId, openingSecond: start, openingDigest, rulesDigest: binding.digest, engagementId: event.id },
      exchangedFire: true, defending: true, a: { posture: "attack", windows: [{ ...a.window, facing: b.effective.armor }] },
      b: { posture: "defense", windows: [{ ...b.window, facing: a.effective.armor }] }, intensity: facts }, draw, originals.get(event.id), reviewOnly);
    if (evaluated.status !== "contest") return invalid("没有成立的共同战果，请重新核对合成事件输入");
    const effects = r2EffectBudget(evaluated.dice.outcome, effectRules);
    const pools = (["a", "b"] as const).flatMap(side => {
      const from = event[side];
      const { effective: plan, window } = side === "a" ? a : b;
      const paid = window.receipts[0]!;
      const duration = contact.toSecond - contact.fromSecond;
      const seconds = duration - paid.reservedSeconds;
      const raw = rawR2LossBudget(plan.losses.map((pool, index) => {
        const group = pool.focusGroup;
        const original = plan.lossBudget[group];
        if (!original || !Object.hasOwn(paid.lossBudget, group)) return invalid("未核实的损失侧重预算");
        const focusWeight = paid.lossBudget[group]! / original;
        return { id: String(index), categoryFactor: 1, focusWeight,
          exposure: pool.sources.reduce((sum, row) => sum + row.exposedCount, 0) * seconds / duration };
      }), effects[side].lossRate, evaluated.intensity.multiplier);
      return plan.losses.map((pool, index) => ({ deploymentId: from.deploymentId, equipmentId: pool.equipmentId,
        sources: pool.sources.map(row => ({ ...row, exposedShareSeconds: row.exposedCount * seconds })), amount: raw[String(index)]! }));
    });
    const loss = applyR2SharedLossBatch({ ...working, deployments: document }, { eventId: evaluated.dice.record.digest, atSecond: contact.toSecond, pools });
    const result = applyR2Aftermath(loss.state, ready, { dice: evaluated.dice.record, effects: effectRules, contact, roundEndSecond: end,
      a: a.command, b: b.command, objectives: event.objectives, delay: event.delay });
    const { state, ...effectsReceipt } = result;
    working = state;
    for (const motion of Object.values(effectsReceipt.motion)) {
      if (motion.ended > contact.toSecond) reassessLane(working, operations.lanes, motion.deploymentId, motion.proofRef, motion.status === "finished");
    }
    receipts.push({ contest: event.id, contact, episode, fire: event.fire, support: [...a.support, ...b.support],
      commitments: [a.window.receipts[0]!, b.window.receipts[0]!], dice: evaluated.dice.record,
      intensity: evaluated.intensity, losses: loss.receipts, effects: effectsReceipt });
  }
  const document = ensureDeploymentDocument(working);
  for (const entity of document.entities) if (entity.readiness) entity.readiness = advance(entity.readiness, ready, end, `end:${digestOf([openingDigest, entity.id])}`);
  return { kind: "r2-isolated" as const, campaignId: opening.campaignId, openingDigest, openingHour: opening.hour, ordersDigest: frozen.digest,
    decisionsDigest: digestOf(frozen.decisions), rulesDigest: binding.digest, closingHour,
    candidateState: { ...working, deployments: document, hour: closingHour }, receipts,
    ...(resumed.receipts.length ? { withdrawals: resumed.receipts } : {}) };
}

export type R2IsolatedRound = ReturnType<typeof computeRound> & {
  replayEvidence?: { sourceNodeId: string; sourceRoundDigest: string; lineageDigest: string };
};
// 复核依据与待审对象分离，不向候选序列化期初、私令或本机路径。
const reviews = new WeakMap<R2IsolatedRound, () => R2IsolatedRound>();
export function runR2IsolatedRound(saveDir: string, opening: CampaignState, frozen: FrozenOrders, closingHour: number,
  encounters: readonly R2IsolatedEncounter[], draw?: () => number, original?: (event: R2IsolatedEncounter) => R2OriginalDice | undefined,
  replayEvidence?: R2IsolatedRound["replayEvidence"]): R2IsolatedRound {
  const source = structuredClone({ opening, frozen, encounters, replayEvidence });
  const originals = new Map(encounters.map(event => [event.id, structuredClone(original?.(event))]));
  const calculate = (reviewOnly: boolean) => ({
    ...computeRound(saveDir, source.opening, source.frozen, closingHour, source.encounters, reviewOnly ? undefined : draw, originals, reviewOnly),
    ...(source.replayEvidence ? { replayEvidence: source.replayEvidence } : {}),
  });
  const result = structuredClone(calculate(false));
  reviews.set(result, () => calculate(true));
  return result;
}
function reviewDigest(result: R2IsolatedRound, reviewerId: string, nodeId?: string) {
  // 旧隔离凭据仍可验读，但不能用作有节点来源的重推依据。
  return digestOf(["r2-isolated-review", reviewerId, result, ...(nodeId === undefined ? [] : [nodeId])]);
}
/** 合成审查凭据不具有正式 GmSignature 类型或提交入口。 */
export function sealR2IsolatedRound(result: R2IsolatedRound, reviewerId: string, nodeId?: string) {
  if (nodeId !== undefined && !nodeId.trim()) return invalid("隔离审签来源节点为空");
  if (!reviewerId.trim() || result.kind !== "r2-isolated" || result.receipts.some(row => !row.effects.reviewable)) return invalid("隔离候选仍有未解决的裁定");
  const review = reviews.get(result);
  if (!review) return invalid("首次封存缺少独立期初与冻结依据，请从原工作区重算");
  const expected = review();
  if (digestOf(result.receipts) !== digestOf(expected.receipts)) return invalid("审签复算：战果或核销回执冲突");
  if (digestOf(result) !== digestOf(expected)) return invalid("审签复算：期末状态、时窗或重推来源冲突");
  return { kind: "r2-isolated-review" as const, reviewerId, ...(nodeId === undefined ? {} : { nodeId }),
    digest: reviewDigest(expected, reviewerId, nodeId) };
}

export function verifyR2IsolatedSeal(result: R2IsolatedRound, seal: ReturnType<typeof sealR2IsolatedRound>) {
  if (seal.kind !== "r2-isolated-review" || !seal.reviewerId || result.kind !== "r2-isolated" ||
      result.receipts.some(row => !row.effects.reviewable) || reviewDigest(result, seal.reviewerId, seal.nodeId) !== seal.digest) return invalid("隔离审查摘要已改变");
}
