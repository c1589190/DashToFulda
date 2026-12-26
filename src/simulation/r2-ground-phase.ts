import { seatRegion } from "../model/types.js";
import type { CampaignState } from "../model/campaign.js";
import type { FrozenOrders } from "../orders/types.js";
import { liveBinding } from '../timeline/live-branch.js';
import type { ReconTrialConstraints } from "../reconnaissance/integration.js";
import type { campaignAdjudications } from "./r2-campaign-adjudication.js";
import type { campaignReplayDecisions } from "./r2-campaign-replay.js";
import type { GroundFrontVersion, R2CampaignRules } from "./r2-campaign-rules.js";
import { runR2CampaignGround } from "./r2-isolated-round.js";
import type { FrozenAirShare, GroundPhaseOutcome, TimeWindow } from "./types.js";
import type { createR2CampaignMovement } from "./r2-campaign-movement.js";

type Ground = ReturnType<typeof runR2CampaignGround>;
export interface R2TrialSummary {
  schemaVersion: 1;
  engagements: Ground["receipts"];
  withdrawals?: Ground["withdrawals"];
  actions: ReturnType<ReturnType<typeof createR2CampaignMovement>["receipts"]>;
  movement: ReturnType<typeof createR2CampaignMovement>["movements"];
  groundVersion?: GroundFrontVersion;
  coverage?: ReturnType<typeof createR2CampaignMovement>['coverage'];
  sourceDigest?: string;
  distanceModel?: 'range-v1';
}

export function groundR2(saveDir: string, opening: CampaignState, frozen: FrozenOrders, window: TimeWindow, config: R2CampaignRules,
  shares: ReadonlyMap<string, FrozenAirShare>, recon: ReconTrialConstraints | undefined, reviewOnly: boolean,
  workspace?: string, replay?: ReturnType<typeof campaignReplayDecisions>, adjudications?: ReturnType<typeof campaignAdjudications>,dice?:import('./interactive-dice.js').DiceGate) {
  const live=liveBinding(saveDir);
  if(live && live.groundVersion!==config.groundFronts?.version) throw Error('GROUND_VERSION_CONFLICT');
  const distanceModel = replay?.distanceModel ?? live?.distanceModel;
  if (distanceModel && config.groundFronts) throw Error('GROUND_VERSION_CONFLICT');
  if (distanceModel) config = { ...config, distanceModel };
  const settled = runR2CampaignGround(saveDir, opening, frozen, window.endHour, config, shares, recon, reviewOnly, workspace, replay, adjudications,dice);
  const { actions, movements } = settled.execution!;
  const actionByDeployment = new Map(actions.map(action => [action.deploymentId, action]));
  const result: GroundPhaseOutcome = {
    window,
    movements: movements.map(move => ({ unitId: move.deploymentId, from: move.from, to: move.to, startHour: move.fromSecond / 3600,
      endHour: move.toSecond / 3600, actualPosition: move.to, taskId: move.actionId, status: "executed" })),
    engagements: settled.receipts.map(row => {
      const theater = seatRegion(actionByDeployment.get(row.effects.motion.a.deploymentId)!.seat);
      return { id: row.contest, theater: theater === "hq" ? "fulda" : theater, attackerUnit: row.effects.motion.a.deploymentId,
        defenderUnit: row.effects.motion.b.deploymentId, shareIds: row.support.map(support => support.id), startHour: row.contact.fromSecond / 3600,
        endHour: row.contact.toSecond / 3600, outcome: row.effects.outcome };
    }),
    consumedShareIds: settled.receipts.flatMap(row => row.support.map(support => support.id)),
    losses: settled.receipts.flatMap(row => row.losses.filter(loss => loss.whole > 0).map(loss => ({ unitId: loss.nodeId,
      personnel: loss.equipmentId ? 0 : loss.whole, equipment: loss.equipmentId ? { [loss.equipmentId]: loss.whole } : {} }))),
  };
  const summary: R2TrialSummary = { schemaVersion: 1, engagements: settled.receipts, ...(settled.withdrawals ? { withdrawals: settled.withdrawals } : {}),
    actions, movement: movements, ...(settled.execution?.coverage ? {coverage:settled.execution.coverage,groundVersion:config.groundFronts?.version} : {}), ...(config.distanceModel ? {distanceModel:config.distanceModel} : {}), ...(replay ? { sourceDigest: replay.digest } : {}) };
  return { outcome: result, summary, state: { ...settled.candidateState, hour: opening.hour } };
}