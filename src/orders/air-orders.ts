import { z } from "zod";
import { seatRegion, seatSide } from "../model/types.js";
import type { CampaignState } from "../model/campaign.js";
import { OrderError, type OrderCandidate, type FrozenOrders } from "./types.js";

const id = z.string().min(1).max(128).refine(s => s.trim() === s);
const orders = z.array(z.strictObject({
  shareId: id, baseId: id, theater: z.enum(["fulda", "northag", "south"]),
  mission: z.enum(["cap", "close-support", "independent-strike"]),
  sorties: z.number().int().positive(),
}));

export function validateAirOrders(candidate: OrderCandidate, bases?: CampaignState["airbases"]) {
  if (candidate.airOrders === undefined) return;
  const details = { seat: candidate.seat, candidateId: candidate.id };
  if (seatRegion(candidate.seat) !== "hq") throw new OrderError("ORDER_UNAUTHORIZED", "航空份额仅总部可下达", details);
  const parsed = orders.safeParse(candidate.airOrders);
  if (!parsed.success) throw new OrderError("INVALID_ORDER", "航空份额格式无效", details);
  const ids = new Set<string>();
  for (const share of parsed.data) {
    if (ids.has(share.shareId)) throw new OrderError("INVALID_ORDER", "航空份额编号重复", details);
    ids.add(share.shareId);
    if (bases && bases[share.baseId]?.side !== seatSide(candidate.seat)) {
      throw new OrderError("ORDER_UNAUTHORIZED", "须使用本方机场", details);
    }
  }
}

export function approvedShares(frozen: FrozenOrders) {
  return Object.values(frozen.decisions).flatMap(d => (d.airOrders ?? []).map(order => ({ ...order, side: seatSide(d.seat) })));
}
