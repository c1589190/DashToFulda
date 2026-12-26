import type { CommandAssignments } from "../formations/assignment.js";
import type { CommandRelations } from "../formations/command-links.js";
import type { FormationDocument } from "../formations/tree.js";
import type { DeploymentDocument, LossLedger } from "../deployment/types.js";
import type { GeoPoint, Side } from "./types.js";
import type { IntelligenceState } from "../intelligence/types.js";
import type { ReconCampaignState } from "../reconnaissance/types.js";
import type { R1CampaignState } from "../simulation/r1-types.js";
import type { MobilizationState } from "../mobilization/types.js";
import type { ReforgerState } from "../reforger/types.js";
import type { CombatRuleRef } from "./combat-rules.js";

export interface UnitLosses {
  personnel: number;
  equipment: Record<string, number>;
}

export interface UnitSymbol {
  /** Military function/branch code used by the map's historical NATO-style symbol set. */
  arm: string;
  echelon: "battalion" | "regiment" | "brigade" | "division" | "corps" | "army" | "armyGroup";
  label: string;
}

export interface OperationalUnit {
  /** 地图作战半径，属于单位持久元数据；部署投影刷新时保留。 */
  combatRadiusKm?: number;
  /** R1 可选单位基线：初始战力、士气与装备权重。 */
  baseCombatPower?: number;
  initialCombatPower?: number;
  combatPower?: number;
  currentCombatPower?: number;
  morale?: import("../simulation/r1-types.js").MoraleLevel;
  equipmentWeights?: Record<string, number>;
  symbol?: UnitSymbol;
  id: string;
  name: string;
  side: Side;
  formationNodeId: string;
  location: GeoPoint;
  personnel: number;
  equipment: Record<string, number>;
  losses: UnitLosses;
}

export type AirbaseStatus = "normal" | "damaged" | "destroyed";

export interface AirbaseState {
  id: string;
  name: string;
  side: Side | 'civilian';
  location: GeoPoint | null;
  theater?: string;
  role?: string;
  main?: boolean;
  weight?: number;
  users?: string[];
  status: AirbaseStatus;
  /** 可选的航空牌主用机场组。空数组表示无基地组，旧存档省略时沿用单场系数。 */
  mainBases?: Array<{ baseId: string; weight: number }>;
  repairHoursRemaining: number;
}

export interface CampaignState {
  combatPowerRulings?: import("../deployment/combat-power-ruling.js").CombatPowerRuling[];
  victory?: { hour: number; unitIds: string[]; winner: Side | "draw"; cities?: string[] };
  campaignId: string;
  scenarioVersion?: string;
  combatRules?: CombatRuleRef;
  /** 隔离 R2 的强制脱离任务。仅保存未完成项；路线从原规则包核验。 */
  r2PendingWithdrawals?: Array<{ deploymentId: string; actionId: string; diceDigest: string; atSecond: number;
    laneId?: string; elapsed: number; plan?: import('../simulation/r2-retreat.js').RetreatPlan }>;
  /** 节点版按仍在接触的战斗保存一份续算依据，不内嵌往轮历史。 */
  r2GroundSeries?: import('../simulation/r2-ground-continuation.js').GroundSeries[];
  /** 已付清窗口且尚未脱离的实际对位。分面清单只存按轮历史。 */
  r2GroundContacts?: Array<{red:string;blue:string;openingHour:number;contest:string;face:string;
    batch:string;diceDigest:string;settledSecond:number}>;
  groundPowerBonusPct?: { blue: number; red: number };
  reinforcementPlan?: Record<string, {hour:number; lat:number; lon:number; basis:string}>;
  /** 正式游戏时钟，以 H+0 起算的小时数表示。 */
  hour: number;
  /** 状态结构版本；旧快照缺省按 1 读取，新写入为 2。 */
  dataVersion?: number;
  formations: FormationDocument;
  commandAssignments: CommandAssignments;
  /** 可选：临时单元间指挥链接，不改变永久 parent_id。 */
  commandRelations?: CommandRelations;
  /** 可选：显式独立部署实体；缺省时由旧 units 推导。 */
  deployments?: DeploymentDocument;
  /** 可选：统一损失账（直属损失或部署级未分配聚合损失）。 */
  lossLedger?: LossLedger;
  /** 可选：分方情报与私有对应关系；旧快照缺省视为无情报。 */
  intelligence?: IntelligenceState;
  /** 可选：跨轮在途侦察占用；正式快照只保留恢复所需字段。 */
  recon?: ReconCampaignState;
  /** 可选：R1 跨轮态势（制空继承、基线、士气、补给、桥梁、持续任务）。 */
  r1?: R1CampaignState;
  /** 可选：开局动员计划与节点状态；旧存档缺省保持原行为。 */
  mobilization?: MobilizationState;
  /** 可选：返德者预置仓库与分批换装计划；旧存档缺省保持原增援逻辑。 */
  reforger?: ReforgerState;
  units: Record<string, OperationalUnit>;
  airbases: Record<string, AirbaseState>;
}

export function cloneCampaignState(state: CampaignState): CampaignState {
  return structuredClone(state);
}

export function normalizeCandidateState(state: CampaignState, closingHour: number): CampaignState {
  const copy = cloneCampaignState(state);
  copy.hour = closingHour;
  for (const unit of Object.values(copy.units)) {
    for (const model of Object.keys(unit.equipment)) {
      if (!Number.isFinite(unit.equipment[model]) || (unit.equipment[model] ?? 0) < 0) {
        unit.equipment[model] = 0;
      }
    }
  }
  return copy;
}
