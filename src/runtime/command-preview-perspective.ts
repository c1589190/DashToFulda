import type { CampaignState } from "../model/campaign.js";
import { seatSide, type SeatId, type Side, type GeoPoint } from "../model/types.js";
import type { AuthContext } from "./auth.js";
import { digestOf } from "../storage/digest.js";
import { queryIntelligence } from "../intelligence/query.js";

// 情报代号及估计位置只参与接触提示，绝不作为真实单位参与机动或结算。
export interface ContactEstimate {
  id: string;
  side: Side;
  location: GeoPoint;
}

export interface PreviewPerspective {
  key: string;
  full: boolean;
  state: CampaignState;
  baselineDigest: string;
  estimates?: ContactEstimate[];
}

export function isFullPreviewPerspective(auth: AuthContext): boolean {
  return auth.host || auth.roles.has("gm") || auth.has("intel.query.any");
}

export function buildPreviewPerspective(input: {
  auth: AuthContext;
  seat: SeatId;
  state: CampaignState;
}): PreviewPerspective {
  const { auth, seat, state } = input;
  if (isFullPreviewPerspective(auth)) {
    return { key: "full", full: true, state, baselineDigest: digestOf(state) };
  }
  const side = seatSide(seat);
  const enemySide = side === "blue" ? "red" : "blue";
  const estimates: ContactEstimate[] = [];
  if (state.intelligence && auth.canQuerySeat(seat)) {
    const visible = queryIntelligence(state, { side, seat, atHour: state.hour });
    for (const unit of visible.units) {
      if (unit.status !== "active" || !unit.estimatedPosition) continue;
      if (unit.identification !== "partial" && unit.identification !== "full") continue;
      estimates.push({ id: unit.id, side: enemySide, location: { ...unit.estimatedPosition } });
    }
  }
  const projected = structuredClone(state);
  delete projected.intelligence;
  for (const [id, unit] of Object.entries(projected.units)) {
    if (unit.side !== side) delete projected.units[id];
  }
  for (const [id, base] of Object.entries(projected.airbases)) {
    if (base.side === enemySide) delete projected.airbases[id];
  }
  const formations = projected.formations.nodes.filter(node => node.side === side);
  const assignments = Object.entries(projected.commandAssignments).filter(([, value]) => seatSide(value) === side);
  return {
    key: `seat:${seat}`,
    full: false,
    state: projected,
    baselineDigest: digestOf({
      campaignId: projected.campaignId,
      hour: projected.hour,
      formations,
      assignments,
      airbases: projected.airbases,
      units: projected.units,
      estimates,
    }),
    estimates,
  };
}
