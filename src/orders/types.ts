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

export interface OrderCandidate {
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
  preparedBy: Actor;
}

export interface OrderConfirmation {
  candidateId: string;
  confirmedBy: Actor;
  /** 仅接受人工明确确认；GA 不能确认。 */
  decision: "confirm";
  confirmedAt?: string;
}

export interface ConfirmedOrder {
  candidate: OrderCandidate;
  confirmation: OrderConfirmation;
}

export interface FrozenSeatDecision {
  publicIntent?: PublicIntent;
  seat: SeatId;
  candidateId: string;
  kind: OrderKind;
  units: string[];
  confirmedBy: { id: string; role: "dm"; seat: SeatId };
  text?: string;
  transfer?: TransferInstruction;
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
  | "GA_CANNOT_CONFIRM"
  | "UNAUTHORIZED_CONFIRMATION"
  | "MISSING_SEAT_DECISION"
  | "SEAT_UNCONFIRMED"
  | "MULTIPLE_CONFIRMED_ORDERS"
  | "UNKNOWN_UNIT"
  | "ORDER_UNAUTHORIZED"
  | "TRANSFER_FORBIDDEN"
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
