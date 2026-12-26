import { z } from "zod";
import { ensureDeploymentDocument, findDeploymentEntity } from "../deployment/deployments.js";
import { formationCombatView } from '../deployment/combat-power.js';
import { groundLossSettlement } from './r2-ground-loss.js';
import { groundDuration } from './r2-ground-duration.js';
import { checkGroundSeries, previousGroundSeries, verifyExposedSeries, retainGroundContacts, settleGroundContact } from './r2-ground-continuation.js';
import { withFormationIndex } from '../formations/validate.js';
import { COMBAT_DIMENSIONS, loadFormationCombatDefinitions, readFormationEquipmentCatalog } from "../formations/combat-definition.js";
import { exposedGroundMatchups } from './r2-ground-scheduler.js';
import { groundBattleMap } from './r2-ground-fronts.js';
import { createR2CampaignMovement } from "./r2-campaign-movement.js";
import type { campaignAdjudications } from "./r2-campaign-adjudication.js";
import type { campaignReplayDecisions } from "./r2-campaign-replay.js";
import { r2CampaignRules, type R2CampaignRules } from "./r2-campaign-rules.js";
import type { ReconTrialConstraints } from "../reconnaissance/integration.js";
import type { FrozenAirShare } from "./types.js";
import { commitmentPlanner } from "./r2-commitment.js";
import { isolatedOperations, reviewIsolatedContact, verifyContactSequence } from "./r2-isolated-operations.js";
import { ROUND_HOURS } from "./trial.js";
import { bindR2MotionDirective, reassessLane, resumeWithdrawals } from "./r2-isolated-routes.js";
import { rewindTravel, type ScheduledTravelLeg } from "./r2-scheduled-travel.js";
import { retreatContext } from './r2-retreat.js';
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
import { rangeV1, rangedPower } from './r2-distance.js';
import { haversineKm } from '../intelligence/contact.js';
import { evaluateR2Contest, type R2WeightRuling } from "./r2-contest.js";
import { r2DraftOutcome, type R2ContestRuling, type R2OriginalDice, type R2ParameterRevision } from "./r2-draft-store.js";
import { allocateBattleLine, battleMembers, type R2BattleMember } from "./r2-battle-line.js";
import { assertR2ExposureExclusive } from "./r2-frontage.js";
import { r2IntensityRules, selectR2Intensity, type R2IntensityFacts, type R2IntensityOverride } from "./r2-intensity.js";
import { r2EffectBudget, r2EffectRules } from "./r2-loss-budget.js";
import { r2ProbabilityRules } from "./r2-probability.js";
import type { R2RetainedEffects } from "./r2-retention.js";
import { verifyR2RetainedExecution } from "./r2-retention-effects.js";
import type { R2ControlDirective, R2EffectAuthority, R2LossChoice, R2MotionDirective } from "./r2-effect-rulings.js";
import { r2SceneRules } from "./r2-scene.js";

const legacy = z.strictObject({ scene: r2SceneRules, probability: r2ProbabilityRules, intensity: r2IntensityRules });
const dynamic = z.union([legacy.extend({ schemaVersion: z.literal(2), effects: r2EffectRules }), legacy]);
export type R2EncounterParty = Pick<R2AftermathSide, "deploymentId" | "actionId"> & { seat: SeatId; evidence: { observedFireFraction: number } };
type SideInput = R2EncounterParty;
export interface R2IsolatedEncounter {
  id: string;
  contact: R2AftermathInput["contact"];
  fire: { basisRef: string; knownSecond: number; ground?:import('./r2-ground-scheduler.js').GroundLock; series?: string; reportRef?: string; separation?: { basisRef: string; atSecond: number } };
  scene: Parameters<typeof evaluateR2Contest>[2]["scene"];
  intensity: Pick<R2IntensityFacts, "intent">;
  ruling?: R2ContestRuling;
  weightRuling?: R2WeightRuling;
  intensityOverride?: R2IntensityOverride;
  organizationRuling?: R2AftermathInput["organizationRuling"];
  terrainRuling?: { rules: R2IsolatedEncounter["scene"]; adopted: R2IsolatedEncounter["scene"]; authority: R2EffectAuthority };
  parameterRevision?: R2ParameterRevision;
  lossRuling?: { chosen: R2LossChoice; authority: R2EffectAuthority };
  motionRulings?: R2MotionDirective[];
  controlRulings?: R2ControlDirective[];
  a: SideInput;
  b: SideInput;
  participants?: Array<R2EncounterParty & { side: "a" | "b"; fromSecond: number; toSecond: number; priority: number; observedSecond: number; basisRef: string }>;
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
  encounters: readonly R2IsolatedEncounter[], draw: (() => number) | undefined, originals: ReadonlyMap<string, R2OriginalDice | undefined>, reviewOnly: boolean, retentions: ReadonlyMap<string, R2RetainedEffects>,
  formal?: { config: R2CampaignRules; shares: ReadonlyMap<string, FrozenAirShare>; recon?: ReconTrialConstraints; workspace?: string;
    dice?: import('./interactive-dice.js').DiceGate; replay?: ReturnType<typeof campaignReplayDecisions>; adjudications?: ReturnType<typeof campaignAdjudications> }) {
  const binding = opening.combatRules;
  if (binding?.version !== "R2") return invalid("此入口只接受锁定 R2 的独立合成局");
  const manifest = loadCombatManifest(saveDir, binding);
  if (!formal && !manifest.synthetic) return invalid("此入口只接受锁定 R2 的独立合成局");
  const [start, end] = [readinessSecond(opening.hour), readinessSecond(closingHour)];
  verifyFrozenOrders(frozen);
  if (closingHour !== opening.hour + ROUND_HOURS || start >= end || frozen.turn !== opening.hour || frozen.campaignId !== opening.campaignId) return invalid("冻结原令与合成期初不一致");
  const parsed = dynamic.safeParse(manifest.rules.dynamicGround);
  if (!parsed.success) return invalid("请核对动态战果规则版本、五档损率和组织度镜像");
  const effectRules = "effects" in parsed.data ? parsed.data.effects : undefined;
  const definitions = loadFormationCombatDefinitions(saveDir, binding);
  const catalog = readFormationEquipmentCatalog(saveDir, opening.formations);
  const ready = parseReadinessRules(manifest.rules.readiness);
  const tacticRules = parseTacticRules(manifest.rules.tactics);
  const openingDigest = digestOf(opening);
  const receipts = [];
  const bands=formal?.config.groundFronts?.version==='ground-fronts-v3' ? formal.config.groundFronts.durationBands : undefined;
  const originalRules = manifest.rules.r2Campaign as R2CampaignRules | undefined;
  if(formal && (bands || originalRules?.groundFronts?.version==='ground-fronts-v3' || formal.config.retreat || originalRules?.retreat)) {
    const locked=r2CampaignRules.safeParse(manifest.rules.r2Campaign);
    if(!locked.success || digestOf(locked.data)!==digestOf(formal.config)) return invalid('GROUND_VERSION_CONFLICT');
  }
  checkGroundSeries(opening,!!bands);
  const nodeLosses=groundLossSettlement(end,catalog);
  const operations = isolatedOperations(formal ? undefined : manifest.rules.isolatedOperations, opening, frozen, closingHour, formal);
  const carryOver: ScheduledTravelLeg[] = [];
  const resumed = resumeWithdrawals(structuredClone(opening), frozen, ready, operations.lanes, end, formal ? row => carryOver.push(row) : undefined, formal?.config);
  let working = formal ? rewindTravel(resumed.state, carryOver) : resumed.state;
  const movement = formal && createR2CampaignMovement(working, frozen, formal.config, ready, end, formal.recon,
    new Map(resumed.receipts.map(row => [row.deploymentId, row])), {catalog,capable:(state,id)=>{
      const view=formationCombatView(state,id,definitions,{scope:'deployed',catalog});
      if(!view.trainedPower || view.gaps.length) return invalid('GROUND_POWER_UNKNOWN');
      return COMBAT_DIMENSIONS.some(d=>d!=='airDefense' && view.trainedPower![d]>0);
    },card:row=>{
      const action=frozen.decisions[row.seat]?.actions?.find(a=>a.actionId===row.id);
      return (resolveFrozenTactic(saveDir,row.implicit?undefined:action?.parameters?.tacticBinding,tacticRules,
        {campaignId:opening.campaignId,seat:row.seat})?.card ?? tacticRules.presets.get('balanced')!).instructions;
    }});
  if (movement) movement.queueTravel(working, carryOver);
  const scheduled = verifyContactSequence(encounters, start, end)[Symbol.iterator]();
  for (;;) {
    // 一次机动扫描只变更部署，编制树留到核损时再写，分遣和通路复核可复用同一只读索引。
    const step = movement && withFormationIndex(working.formations,()=>movement.next(working));
    if (step) working = step.state;
    const planned = movement ? step?.encounter : scheduled.next().value;
    if (!planned) break;
    const event = formal?.adjudications?.apply(planned) ?? planned;
    const contact = { fromSecond: event.contact.fromSecond, toSecond: event.contact.toSecond };
    const prior=bands && previousGroundSeries(working,event.id,event.fire.series,contact.fromSecond);
    const source = formal?.replay?.lookup(event,prior?.dice);
    const retention = source?.retention ?? retentions.get(event.id);
    const members = battleMembers(event);
    const facts = { intent: event.intensity.intent, reinforcements: 0, exposedFraction: 1 };
    // 节点版由时长表唯一表述时长增长；烈度门槛在同一基准时长下比较实际投入、意图和增援。
    const intensitySeconds=bands ? formal!.config.engagementSeconds : contact.toSecond-contact.fromSecond;
    const intensity = () => selectR2Intensity(parsed.data.intensity,{...facts,durationSeconds:intensitySeconds},event.intensityOverride);
    const level = () => intensity().level;
    if(prior && (event.ruling || source?.ruling || source?.inherited || event.weightRuling || event.parameterRevision || event.terrainRuling ||
      event.organizationRuling || event.motionRulings || event.controlRulings || retention)) return invalid('GROUND_CONTINUATION_RULING_CONFLICT');
    const document = ensureDeploymentDocument(working);
    const location = (id:string)=>findDeploymentEntity(document,id)!.location;
    const ground=formal?.config.groundFronts ? event.fire.ground : undefined;
    if (!!formal?.config.groundFronts!==!!event.fire.ground) return invalid('GROUND_LOCK_MISMATCH');
    const distance = ground?.distance ?? (formal?.config.distanceModel && rangeV1(haversineKm(location(event.a.deploymentId),location(event.b.deploymentId))));
    const snapshot=ground && movement?.coverage?.find(row=>row.batch===ground.batch);
    let matchups=ground?.matchups;
    const matchup=(id:string)=>matchups?.find(m=>m.deploymentId===id);
    const distanceFor=(id:string)=>matchup(id)?.distance ?? distance;
    if (formal?.config.distanceModel && !distance) return invalid('R2_DISTANCE_OUT_OF_RANGE');
    const prepare = (side: R2BattleMember, frontage: number | undefined, intensity: ReadinessIntensity, targetArmor: number) => {
      const actionKind = side.side === "a" ? "attack" : "defend";
      const entity = findDeploymentEntity(document, side.deploymentId);
      const decision = frozen.decisions[side.seat];
      const origin=ground?.sources.find(row=>row.deploymentId===side.deploymentId);
      if (ground && (!origin || (origin.source!==side.deploymentId && entity?.metadata?.groundSource!==origin.source))) return invalid('GROUND_SOURCE_MISMATCH');
      const action:import('../orders/types.js').OrderAction|undefined = origin?.implicit ? {actionId:side.actionId,type:'hold'} : decision?.actions?.find(row => row.actionId === side.actionId);
      const targets = action?.targetUnitIds ?? (action?.targetUnit ? [action.targetUnit] : decision?.units ?? []);
      const node=origin?.node ?? entity?.formationNodeId;
      if (!entity?.readiness || !action || !node || (!origin?.implicit && (!targets.includes(node) || !decision.units.includes(node))) ||
          !side.seat.startsWith(`${entity.side}:`) || entity.id !== side.deploymentId) return invalid("实际出力缺少冻结事项与匹配的部署窗口");
      if ("tactics" in side || "losses" in side || Object.keys(side.evidence).some(key => key !== "observedFireFraction")) {
        return invalid("战力、装甲及损失须由编制派生，外部支援缺少任务核销凭据");
      }
      if ("authorized" in side || "route" in side) return invalid("缺少已核验的原令后续机动及可达路线");
      const scope = { deploymentId: entity.id, engagementId: event.id, fromSecond: side.fromSecond, toSecond: side.toSecond };
      const execution = operations.execute(side.seat, entity, action.actionId, scope,origin);
      if (execution.command.withdrawalRoute && scope.toSecond !== contact.toSecond) {
        const route = execution.command.withdrawalRoute;
        execution.command.withdrawalRoute = { ...route, path: { ...route.path, fromSecond: contact.toSecond,
          toSecond: contact.toSecond + route.path.toSecond - route.path.fromSecond } };
      }
      const key = digestOf([event.id, side.actionId, entity.id]);
      const atContact = advance(entity.readiness, ready, scope.fromSecond, `hold:${key}`);
      const card = resolveFrozenTactic(saveDir, action.parameters?.tacticBinding, tacticRules, { campaignId: opening.campaignId, seat: side.seat })?.card ??
        tacticRules.presets.get("balanced")!;
      // 战术回退也不得动用本批明确留守的份额；分遣子树本身另有实际容量限制。
      const group=ground?.groups.find(g=>g.deploymentIds.includes(entity.id));
      const limit=group ? Math.min(group.people,frontage ?? group.people) : frontage;
      const plan = commitmentPlanner({ ...working, deployments: document }, definitions, entity.side, scope, limit, catalog);
      const chosen = plan(origin && origin.source!==entity.id ? {...card,instructions:{...card.instructions,commit:1,reserve:0}} : card);
      const alternatives = { balanced: plan(tacticRules.presets.get("balanced")!), preserve: plan(tacticRules.presets.get("preserve")!) };
      const coefficients = parsed.data.scene.scenes[event.scene][ground?.meeting?'meeting':actionKind === "attack" ? "attack" : "defense"];
      const inactive = COMBAT_DIMENSIONS.filter((dim, index) => !coefficients[index] || (dim === "fireSupport" && !side.evidence.observedFireFraction));
      if (!chosen.exposure.length) return undefined;
      {
        // 首轮预览暂不排除反装甲；后续以实际暴露的对手检查。
        const antiArmor = targetArmor < Infinity && (parsed.data.scene.blockedFraction < 1 ||
          chosen.penetration.some(group => group.power > 0 && group.penetration >= targetArmor));
        const tactic = settleTacticWindow(atContact, ready, tacticRules, card, { scope, actionId: side.actionId,
          inactive: antiArmor ? inactive : [...inactive, "antiArmor"],
          ...(ground ? {distanceIntensity:distanceFor(entity.id)!.intensity} : {}),
          ...(prior ? {paidTactics:prior.paid.find(p=>p.deploymentId===entity.id)?.tactics} : {}),
          pools: chosen.actualPools, chosen, alternatives, intensity, retainedStock: retention?.execution?.supply?.stock.get(side.deploymentId) });
        const effective = tactic.receipt.fallback ? alternatives[tactic.receipt.fallback.preset] : chosen;
        if (!tactic.receipt.exposedShares) return undefined;
        const commit = () => {
          execution.paySupport();
          const result = advanceReadiness(tactic.state, ready, { distanceIntensity:distanceFor(entity.id)?.intensity, id: `engage:${key}`, fromSecond: tactic.state.settledSecond,
            toSecond: scope.toSecond, activity: "engage", intensity, action: actionKind });
          if (result.status !== "completed") return invalid("战备只能支撑较短交战窗口");
          entity.readiness = advance(result.state, ready, contact.toSecond, `post-hold:${key}`);
          return result.supply;
        };
        return { ...execution, atContact, effective, commit, position: { ...entity.location }, window: { ...scope, support: execution.support,
          observedFireFraction: side.evidence.observedFireFraction, penetration: effective.penetration, receipts: [tactic.receipt] } };
      }
    };
    // 回退可能改变实际装甲目标和烈度。先求双方一致的投入方案，工作副本不核销。
    const preview = () => {
      type Prepared = NonNullable<ReturnType<typeof prepare>>;
      type Booked = { row: R2BattleMember; shares: number; value: Prepared };
      let previous: Booked[] | undefined;
      const seen = new Set<string>();
      for (;;) {
        const intensity = level();
        const eligible = (["a", "b"] as const).flatMap(side => allocateBattleLine(members.filter(row => row.side === side), formal?.config.frontage,
          (row, available) => {
            const target = (previous ?? []).filter(other => other.row.side !== row.side && (!ground || matchup(row.deploymentId)?.opponents.includes(other.row.deploymentId)) && other.row.fromSecond < row.toSecond && row.fromSecond < other.row.toSecond)
              .flatMap(other => other.value.effective.armor).filter(group => group.armor > 0 && group.quantity > 0);
            const value = prepare(row, available, intensity, previous ? Math.min(...target.map(row => row.armor)) : 0);
            return value && { shares: value.window.receipts[0]!.exposedShares, value };
          }));
        if (ground) {
          if(!snapshot) return invalid('GROUND_LOCK_MISMATCH');
          matchups=exposedGroundMatchups(ground,snapshot.disks,new Map(eligible.map(item=>[item.row.deploymentId,item.shares])));
        }
        const booked=ground ? eligible.filter(item=>matchup(item.row.deploymentId)) : eligible;
        const shape = (rows: Booked[]) => digestOf(rows.map(row => [row.row, row.shares, row.value.effective.armor, row.value.window.receipts]));
        const key = `${intensity}:${shape(booked)}`;
        const exposures = booked.reduce((sum, item) => sum + item.shares * (item.row.toSecond - item.row.fromSecond), 0);
        const total = booked.reduce((sum, item) => sum + item.value.effective.capacity * (item.row.toSecond - item.row.fromSecond), 0);
        facts.exposedFraction = total ? exposures / total : 0;
        facts.reinforcements = Math.max(0, booked.length - 2);
        if (previous && intensity === level() && shape(previous) === shape(booked)) return booked;
        if (seen.has(key)) return invalid("装甲对位、投入与烈度回退冲突，请复核战术条件");
        seen.add(key);
        previous = booked;
      }
    };
    const booked = withFormationIndex(working.formations, preview);
    if(ground && matchups) ground.matchups=matchups;
    if(bands && ground) verifyExposedSeries(working,ground,prior);
    const a = booked.find(item => item.row.deploymentId === event.a.deploymentId)?.value;
    const b = booked.find(item => item.row.deploymentId === event.b.deploymentId)?.value;
    if (!a || !b) return invalid("R2_FRONTAGE_LEAD_NOT_EXPOSED");
    assertR2ExposureExclusive(booked.flatMap(row => row.value.effective.exposure));
    const episode = ground ? event.fire.basisRef : reviewIsolatedContact({ fromSecond: contact.fromSecond, toSecond: Math.min(a.window.toSecond, b.window.toSecond) }, a, b, ready, event.fire, formal?.config.distanceModel);
    const paidSupply = new Map(booked.map(item => [item.row.deploymentId, item.value.commit()]));
    const windows = (side: "a" | "b") => booked.filter(item => item.row.side === side).map(({ value }) => ({ ...value.window,
      ...(ground ? {opponents:matchup(value.entity.id)?.opponents} : {}),
      ...(distance ? {receipts:value.window.receipts.map(receipt=>({...receipt,result:rangedPower(receipt.result,distanceFor(value.entity.id)!)}))} : {}),
      facing: side === "a" ? b.effective.armor : a.effective.armor, exposedArmor: value.effective.armor }));
    const interactive = prior ? undefined : formal?.dice?.draw({...contact,scene:event.scene,distance,
      ...(ground ? {front:{batch:ground.batch,segment:ground.face.segment,segments:ground.face.segments,length:ground.face.length}}:{}),forces:booked.map(({row,value})=>{
      const action=frozen.decisions[row.seat]?.actions?.find(item=>item.actionId===row.actionId);
      const binding=action?.parameters?.tacticBinding as {preset?:string;card?:unknown}|undefined;
      const receipt=value.window.receipts[0]!;
      return {party:row.side,id:row.deploymentId,side:value.entity.side,position:value.position,
        name:working.units[value.entity.formationNodeId]?.name ?? row.deploymentId,shares:receipt.exposedShares,
        tactic:receipt.fallback?.preset ?? binding?.preset ?? (binding?.card?'custom':'balanced')};
    })},ground && snapshot ? ()=>groundBattleMap(snapshot,ground) : undefined);
    const evaluated = prior ? {status:'contest' as const,intensity:intensity(),evidence:[],weightSelection:undefined,
      dice:{record:prior.dice,outcome:r2DraftOutcome(prior.dice)}} :
      evaluateR2Contest(formal?.workspace ?? saveDir, parsed.data, { ...contact, scene: event.scene, intensitySeconds,
      anchor: { campaignId: opening.campaignId, openingSecond: start, openingDigest, rulesDigest: binding.digest, engagementId: event.id },
      exchangedFire: true, defending: true, a: { posture: ground?.meeting?'meeting':"attack", windows: windows("a") }, b: { posture: ground?.meeting?'meeting':"defense", windows: windows("b") },
      grouped: booked.length > 2 || booked.some(({ row }) => row.fromSecond !== contact.fromSecond || row.toSecond !== contact.toSecond),
      intensity: facts, override: event.intensityOverride, ruling: event.ruling ?? source?.ruling, weightRuling: event.weightRuling,
      parameterRevision: event.parameterRevision }, interactive ?? draw, source?.inherited ?? originals.get(event.id), reviewOnly);
    if (evaluated.status !== "contest") return invalid("没有成立的共同战果，请重新核对合成事件输入");
    const effects = r2EffectBudget(evaluated.dice.outcome, effectRules);
    const ordered = [a, b, ...booked.map(item => item.value).filter(row => row !== a && row !== b)];
    const commitments = ordered.map(row => row.window.receipts[0]!);
    const duration=bands && ground && groundDuration(bands,prior?.effectiveSeconds ?? 0,ground,commitments,event.id,evaluated.dice.record.digest,contact.toSecond);
    const parties = new Map(booked.map(item => [item.row.deploymentId, item.row.side]));
    const loss=nodeLosses.record({...working,deployments:document},{...contact,duration,parties,retention,chosen:event.lossRuling?.chosen,
      diceDigest:evaluated.dice.record.digest,melee:ground?.meleeLossMultiplier,
      rows:booked.map(({row,value})=>({paid:value.window.receipts[0]!,rate:effects[row.side].lossRate,
        plan:{losses:value.effective.losses,lossBudget:value.effective.lossBudget},
        multiplier:evaluated.intensity.multiplier*(distanceFor(row.deploymentId)?.intensity ?? 1)}))});
    const motion = [...(event.motionRulings ?? []), ...(retention?.execution?.motion ?? [])];
    const motionRulings = new Map(motion.map(row => {
      const unit = findDeploymentEntity(document, row.deploymentId);
      if (!unit || !parties.has(row.deploymentId)) return invalid("R2_EFFECT_MOTION_SOURCE_CONFLICT");
      const bound = formal?.config.retreat && row.mode === 'withdraw' ?
        { authority: row.authority, position: row.position, withdrawalLaneIds: row.laneIds } :
        bindR2MotionDirective(row, operations.lanes, unit, contact.toSecond);
      return [row.deploymentId, bound];
    }));
    if (motion.length !== motionRulings.size) return invalid("R2_EFFECT_MOTION_SOURCE_CONFLICT");
    const controlRulings = [...(event.controlRulings ?? []), ...(retention?.execution?.control ?? [])];
    const objectives = prior ? [] : [...event.objectives ?? []];
    for (const choice of controlRulings) if (!objectives.some(row => row.id === choice.objectiveId)) {
      const target = formal?.config.objectives.find(row => row.id === choice.objectiveId);
      if (!target) return invalid("R2_EFFECT_CONTROL_TARGET_UNKNOWN");
      objectives.push({ ...target, claimants: [] });
    }
    const trail: ScheduledTravelLeg[] = [];
    const result = applyR2Aftermath(loss.state, ready, { dice: evaluated.dice.record, effects: effectRules, distanceIntensity:distance?.intensity, groupIntensity:ground && new Map(ground.matchups.map(m=>[m.deploymentId,m.distance.intensity])), contact, roundEndSecond: end,
      a: a.command, b: b.command, reinforcements: booked.filter(item => item.value !== a && item.value !== b)
        .map(({ row, value }) => ({ ...value.command, side: row.side })),
      ...(prior ? {continued:event.fire.series} : {}),
      ...(formal?.config.retreat ? {retreat:retreatContext(formal.config,document.entities,parties,ground,snapshot?.disks)} : {}),
      objectives, delay: event.delay, organizationRuling: event.organizationRuling, motionRulings, controlRulings,
      retainedOrganization: retention?.organization },
      (state, deploymentId, proofRef) => { reassessLane(state, operations.lanes, deploymentId, proofRef, true); },
      movement ? leg => trail.push(leg) : undefined);
    const { state, ...effectsReceipt } = result;
    if(!formal?.config.retreat && ground?.meeting && result.outcome.endsWith('-decisive')) {
      const retreat=result.outcome==='a-decisive'?'b':'a';
      if(booked.some(({row})=>row.side===retreat && !motionRulings.has(row.deploymentId))) effectsReceipt.reviewable=false;
    }
    working = state;
    if(ground) settleGroundContact(working,ground,evaluated.dice.record,contact.toSecond,duration && {
      attack:a.entity.side,effectiveSeconds:duration.cumulative,lossEvent:duration.lossEvent,commitments});
    if(!prior) formal?.dice?.settled(evaluated.dice.record,result.outcome,loss.receipts,
      [result.motion.a,result.motion.b].map(m=>[m.organization.before,m.organization.after]),!!duration);
    movement?.settle(event, working, result.outcome, new Set(booked.map(item => item.row.deploymentId)));
    const motions = [...Object.values(effectsReceipt.motion), ...(effectsReceipt.reinforcementMotion ?? [])];
    for (const motion of motions) {
      if (motion.ended <= contact.toSecond) continue;
      const lastLeg = motion.legs?.filter(leg => leg.toSecond > leg.fromSecond).at(-1);
      reassessLane(working, operations.lanes, motion.deploymentId, motion.proofRef, lastLeg?.arrived ?? (motion.status === "finished"));
    }
    if (movement && trail.length) {
      working = rewindTravel(working, trail);
      movement.queueTravel(working, trail);
    }
    const supply = { stock: commitments.map(row => row.stock), engagement: commitments.map(row => paidSupply.get(row.scope.deploymentId)!),
      movement: motions.map(row => row.supply ?? []) };
    verifyR2RetainedExecution(retention?.execution, { contact, effects: effectsReceipt, supply, commitments });
    receipts.push({ contest: event.id, contact, episode, fire: event.fire, support: ordered.flatMap(row => row.support),
      ...(event.participants ? { participants: members.map(member => ({ ...member, exposure: booked.find(item => item.row.deploymentId === member.deploymentId)?.row &&
        booked.filter(item => item.row.deploymentId === member.deploymentId).map(item => ({ fromSecond: item.row.fromSecond, toSecond: item.row.toSecond, shares: item.shares }))[0] })) } : {}),
      commitments, supply, dice: evaluated.dice.record, ...(distance ? {distance} : {}),
      ...(formal?.config.cityControl || ground ? { sceneEvidence: evaluated.evidence, scene: event.scene,
        strengths: ordered.map(({ effective, position }) => ({ position, personnel: effective.capacity,
          operable: effective.operable, committed: effective.committed })) } : {}),
      intensity: evaluated.intensity, ...(event.terrainRuling ? { terrainRuling: event.terrainRuling } : {}),
      ...(event.lossRuling ? { lossRuling: event.lossRuling } : {}), ...(event.weightRuling ? { weightSelection: evaluated.weightSelection } : {}),
      ...(a.effective.selection.ruling || b.effective.selection.ruling ? { powerSelections: [a.effective.selection, b.effective.selection] } : {}),
      ...(duration ? {duration} : {}),lossInputs: loss.inputs, ...(retention ? { retention: { ...retention.choice, sourceId: retention.sourceId,
        sourceRoundDigest: retention.sourceRoundDigest } } : {}),
      ...(retention || event.lossRuling ? { ruleLossInputs: loss.ruleInputs } : {}), losses: loss.receipts, effects: effectsReceipt });
  }
  formal?.replay?.finish();
  formal?.adjudications?.finish();
  working=nodeLosses.finish(working);
  if(bands) {
    retainGroundContacts(working,(working.r2GroundContacts ?? []).filter(p=>working.units[p.red]?.personnel && working.units[p.blue]?.personnel));
    checkGroundSeries({...working,hour:closingHour},true);
    if(formal?.dice) for(const row of receipts) formal.dice.nodeLosses(row.dice,row.losses);
  }
  const document = ensureDeploymentDocument(working);
  for (const entity of document.entities) if (entity.readiness) entity.readiness = advance(entity.readiness, ready, end, `end:${digestOf([openingDigest, entity.id])}`);
  return { kind: "r2-isolated" as const, campaignId: opening.campaignId, openingDigest, openingHour: opening.hour, ordersDigest: frozen.digest,
    decisionsDigest: digestOf(frozen.decisions), rulesDigest: binding.digest, closingHour,
    candidateState: { ...working, deployments: document, hour: closingHour }, receipts,
    ...(resumed.receipts.length ? { withdrawals: resumed.receipts } : {}),
    ...(movement ? { execution: { movements: movement.movements, actions: movement.receipts(working), coverage:movement.coverage } } : {}) };
}

export function runR2CampaignGround(saveDir: string, opening: CampaignState, frozen: FrozenOrders, closingHour: number,
  config: R2CampaignRules, shares: ReadonlyMap<string, FrozenAirShare>, recon: ReconTrialConstraints | undefined, reviewOnly: boolean,
  workspace?: string, replay?: ReturnType<typeof campaignReplayDecisions>, adjudications?: ReturnType<typeof campaignAdjudications>, dice?:import('./interactive-dice.js').DiceGate) {
  return computeRound(saveDir, opening, frozen, closingHour, [], undefined, new Map(), reviewOnly, new Map(), { config, shares, recon, workspace, replay, adjudications, dice });
}

export type R2IsolatedRound = ReturnType<typeof computeRound> & {
  replayEvidence?: { sourceNodeId: string; sourceRoundDigest: string; lineageDigest: string; retentionDigest?: string };
};
// 复核依据与待审对象分离，不向候选序列化期初、私令或本机路径。
const reviews = new WeakMap<R2IsolatedRound, () => R2IsolatedRound>();
export function runR2IsolatedRound(saveDir: string, opening: CampaignState, frozen: FrozenOrders, closingHour: number,
  encounters: readonly R2IsolatedEncounter[], draw?: () => number, original?: (event: R2IsolatedEncounter) => R2OriginalDice | undefined,
  replayEvidence?: R2IsolatedRound["replayEvidence"], retention: ReadonlyMap<string, R2RetainedEffects> = new Map()): R2IsolatedRound {
  const source = structuredClone({ opening, frozen, encounters, replayEvidence });
  const originals = new Map(encounters.map(event => [event.id, structuredClone(original?.(event))]));
  const retained = structuredClone(new Map(retention));
  const calculate = (reviewOnly: boolean) => ({
    ...computeRound(saveDir, source.opening, source.frozen, closingHour, source.encounters, reviewOnly ? undefined : draw, originals, reviewOnly, retained),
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
