import type { SeatId } from "../model/types.js";

export type OrderKind = "command" | "request" | "hold" | "transfer";

export type ActorRole = "dm" | "ga" | "gm";

export interface Actor {
  id: string;
  role: ActorRole;
  seat?: SeatId;
}

export interface TransferInstruction {
  nodeId: string;
  toSeat: SeatId;
}

export const PUBLIC_INTENTS = [
  "move-north",
  "pressure",
  "delay",
  "secure",
  "advance",
  "contact",
  "redeploy",
  "defend",
] as const;
export type PublicIntent = (typeof PUBLIC_INTENTS)[number];

export interface ReportCitation {
  reportId: string;
  version?: number;
  reportVersionId?: string;
}

/** R1 事项级行动；旧单事项入口继续由 kind/units 表达。 */
export interface OrderAction {
  actionId: string;
  type: string;
  targetUnitIds?: string[];
  targetUnit?: string;
  targetId?: string;
  constraints?: Record<string, unknown>;
  priority?: number;
  conditions?: Array<Record<string, unknown>>;
  dependencies?: string[];
  startHour?: number;
  endHour?: number;
  earliestEffectiveHour?: number;
  shareIds?: string[];
  parameters?: Record<string, unknown>;
}

export type AirOrder = Pick<import("../simulation/types.js").AirShare,
  "shareId" | "theater" | "mission" | "sorties" | "baseId">;

export interface OrderCandidate {
  airOrders?: AirOrder[];
  publicIntent?: PublicIntent;
  id: string;
  campaignId: string;
  turn: number;
  seat: SeatId;
  kind: OrderKind;
  units: string[];
  /** 私令正文，仅保留在冻结原令中，不进入日志或复盘投影。 */
  text?: string;
  expiresAtHour?: number;
  transfer?: TransferInstruction;
  /** R1 扩展：事项包与决策时点；缺省时保持旧单事项语义。 */
  version?: number;
  actions?: OrderAction[];
  decisionHour?: number;
  confirmationHour?: number;
  earliestEffectiveHour?: number;
  citedReports?: ReportCitation[];
  preparedBy: Actor;
}

export interface OrderConfirmation {
  candidateId: string;
  confirmedBy: Actor;
  /** 仅接受人工明确确认；GA 不能确认。 */
  decision: "confirm";
  confirmedAt?: string;
  /** 确认时绑定的候选版本与内容摘要；改稿后旧确认失效。 */
  candidateVersion?: number;
  contentDigest?: string;
}

export interface ConfirmedOrder {
  candidate: OrderCandidate;
  confirmation: OrderConfirmation;
}

export interface FrozenSeatDecision {
  airOrders?: AirOrder[];
  publicIntent?: PublicIntent;
  seat: SeatId;
  candidateId: string;
  kind: OrderKind;
  units: string[];
  confirmedBy: { id: string; role: "dm"; seat: SeatId };
  text?: string;
  transfer?: TransferInstruction;
  version?: number;
  actions?: OrderAction[];
  decisionHour?: number;
  confirmationHour?: number;
  earliestEffectiveHour?: number;
  citedReports?: ReportCitation[];
  /** 冻结时由候选内容导出的原令摘要（R1 记录）。 */
  orderDigest?: string;
}

export interface FrozenOrders {
  campaignId: string;
  turn: number;
  decisions: Record<SeatId, FrozenSeatDecision>;
  /** 绑定的已发布前置侦察摘要；旧流程或未启用时缺省。 */
  reconDigest?: string;
  digest: string;
}

export type OrderErrorCode =
  | "INVALID_ORDER"
  | "INVALID_ACTOR"
  | "CAMPAIGN_MISMATCH"
  | "STALE_ROUND"
  | "ORDER_EXPIRED"
  | "UNKNOWN_CANDIDATE"
  | "DUPLICATE_CANDIDATE"
  | "STALE_CONFIRMATION"
  | "GA_CANNOT_CONFIRM"
  | "UNAUTHORIZED_CONFIRMATION"
  | "MISSING_SEAT_DECISION"
  | "SEAT_UNCONFIRMED"
  | "MULTIPLE_CONFIRMED_ORDERS"
  | "UNKNOWN_UNIT"
  | "ORDER_UNAUTHORIZED"
  | "TRANSFER_FORBIDDEN"
  | "REFORGER_NOT_READY"
  | "HOLD_WITH_UNITS"
  | "FROZEN_ORDERS_MODIFIED";

export class OrderError extends Error {
  readonly code: OrderErrorCode;
  readonly seat?: SeatId;
  readonly candidateId?: string;

  constructor(code: OrderErrorCode, message: string, details: { seat?: SeatId; candidateId?: string } = {}) {
    super(message);
    this.name = "OrderError";
    this.code = code;
    this.seat = details.seat;
    this.candidateId = details.candidateId;
  }
}
