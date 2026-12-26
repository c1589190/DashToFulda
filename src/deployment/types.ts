import type { AggregateQuantity, FormationTree, Quantity } from "../formations/model.js";
import type { CommandRelations } from "../formations/command-links.js";
import type { CommandAssignments } from "../formations/assignment.js";
import type { Side, GeoPoint } from "../model/types.js";
import type { OperationalReadiness } from "../readiness/model.js";

export type DeploymentKind = "formation" | "detachment" | "headquarters";

export interface HeadquartersInfo {
  echelon: string;
  type: string;
  seatId?: string;
  /** 可选显式指挥范围：编制节点或部署实体 ID 列表。 */
  commandScope?: string[];
  note?: string;
}

export interface DeploymentEntity {
  id: string;
  name: string;
  side: Side;
  kind: DeploymentKind;
  /** 该部署实体锚定的永久编制节点；包含子树减去更深层部署实体。 */
  formationNodeId: string;
  location: GeoPoint;
  hq?: HeadquartersInfo;
  status?: "active" | "static" | "destroyed";
  /** 仅 R2 独立部署持有；非独立下属引用此状态。 */
  readiness?: OperationalReadiness;
  source?: "explicit" | "legacy-derived" | string;
  metadata?: Record<string, unknown>;
}

export interface DeploymentDocument {
  schemaVersion: 1;
  entities: DeploymentEntity[];
  metadata?: Record<string, unknown>;
}

export type LossAllocation = "direct" | "aggregate";

export interface LossRecord {
  id: string;
  allocation: LossAllocation;
  /** 处理损失时的归属节点（直属或聚合锚点）。 */
  targetNodeId: string;
  targetDeploymentId?: string;
  personnel: number;
  equipment: Record<string, number>;
  hour?: number;
  source?: string;
  note?: string;
}

export interface R2LossRemainder {
  poolId: string;
  item: string;
  remainderUnits: number;
  /** 已耗尽来源的归档余量；仅供审计，不参与补充或换装后的核销。 */
  retiredUnits?: number;
  sequence: number;
  latest: { eventId: string; digest: string; whole: number };
}

export interface LossLedger {
  schemaVersion: 1;
  records: LossRecord[];
  /** 随统一账保留的 R2 小数余量；不保存人员或装备的另一份余额。 */
  r2Remainders?: Record<string, R2LossRemainder>;
  r2LastBatch?: { eventId: string; atSecond: number; digest: string };
  /** 隔离 R2：保留事件与批次摘要，不在快照重复保存整份回执。 */
  r2BatchDigests?: Record<string, string>;
}

export interface UnitSymbolLike {
  arm: string;
  echelon: string;
  label: string;
}

/** 兼容旧版 CampaignState.units 的最小结构；投影外的扩展元数据（如作战半径）原样保留。 */
export interface LegacyUnitLike {
  combatRadiusKm?: number;
  id: string;
  name: string;
  side: Side;
  formationNodeId: string;
  location: GeoPoint;
  personnel: number;
  equipment: Record<string, number>;
  losses: { personnel: number; equipment: Record<string, number> };
  symbol?: UnitSymbolLike;
}

/** 部署、损失与查询接口接受的最小战役状态视图。 */
export interface DeploymentStateView {
  formations: FormationTree;
  deployments?: DeploymentDocument;
  units?: Record<string, LegacyUnitLike>;
  lossLedger?: LossLedger;
  commandAssignments?: CommandAssignments;
  commandRelations?: CommandRelations;
  hour?: number;
  campaignId?: string;
}

export interface MapEntity {
  id: string;
  deploymentId: string;
  formationNodeId: string;
  name: string;
  side: Side;
  kind: DeploymentKind;
  location: GeoPoint;
  isHeadquarters: boolean;
  hq?: HeadquartersInfo;
}

export interface LossEffect {
  personnel: number;
  equipment: Record<string, number>;
  records: LossRecord[];
}

export interface StrengthSummary {
  personnel: AggregateQuantity;
  equipment: Record<string, AggregateQuantity>;
  complete: boolean;
  includedNodeIds: string[];
  /** 尚未分配到具体下属节点的部署级聚合损失。 */
  unallocatedLoss: LossEffect;
  /** 已知/估算合计是否为零或完整。 */
  direct?: {
    personnel: Quantity;
    equipment: Record<string, Quantity>;
  };
}

export type DeploymentErrorCode =
  | "UNKNOWN_FORMATION_NODE"
  | "UNKNOWN_DEPLOYMENT"
  | "DUPLICATE_DEPLOYMENT"
  | "DUPLICATE_DEPLOYMENT_ID"
  | "CROSS_SIDE_DEPLOYMENT"
  | "INVALID_DEPLOYMENT"
  | "INVALID_LOCATION"
  | "INVALID_LOSS"
  | "DUPLICATE_LOSS"
  | "LOSS_EXCEEDS_AVAILABLE"
  | "UNKNOWN_LOSS_TARGET"
  | "UNRESOLVED_AGGREGATE_LOSS"
  | "INCONSISTENT_OPERATIONAL_STATE"
  | "REFORGER_NOT_READY";

export interface OperationalConsistencyIssue {
  code: string;
  message: string;
  entityId?: string;
  nodeId?: string;
  item?: string;
}

export class DeploymentError extends Error {
  readonly code: DeploymentErrorCode;
  readonly entityId?: string;
  readonly details?: Record<string, unknown>;
  readonly issues?: OperationalConsistencyIssue[];
  constructor(
    code: DeploymentErrorCode,
    message: string,
    entityId?: string,
    extra: { details?: Record<string, unknown>; issues?: OperationalConsistencyIssue[] } = {},
  ) {
    super(message);
    this.name = "DeploymentError";
    this.code = code;
    this.entityId = entityId;
    if (extra.details) this.details = extra.details;
    if (extra.issues) this.issues = extra.issues;
  }
}
