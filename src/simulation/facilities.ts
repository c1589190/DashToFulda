import type { AirbaseState, AirbaseStatus } from "../model/campaign.js";
import type { FacilityDamage } from "./types.js";

export function airbaseCoefficient(airbase: Pick<AirbaseState, "status">): number {
  switch (airbase.status) {
    case "normal":
      return 1;
    case "damaged":
      return 0.5;
    case "destroyed":
      return 0;
  }
}

export function freezeOpeningCoefficients(
  airbases: Record<string, AirbaseState>,
): Record<string, number> {
  const output: Record<string, number> = {};
  for (const id of Object.keys(airbases).sort()) {
    const airbase = airbases[id];
    if (airbase) {
      const group = airbase.mainBases;
      if (!group) {
        output[id] = airbaseCoefficient(airbase);
        continue;
      }
      const seen = new Set<string>();
      let total = 0, usable = 0;
      for (const {baseId, weight} of group) {
        const member = airbases[baseId];
        if (!member || member.side !== airbase.side || seen.has(baseId) || !Number.isFinite(weight) || weight <= 0) {
          throw new Error('航空牌主用机场组无效');
        }
        seen.add(baseId);
        total += weight;
        if (member.status === 'normal') usable += weight;
      }
      output[id] = total ? 0.1 + 0.9 * (usable / total) : 1;
    }
  }
  return output;
}

/**
 * 期末推进设施：先修复期初已有损伤，再应用本轮 3C 新伤。
 * 新伤不在同一四小时窗口内消耗修复时间，故不影响本轮已冻结系数。
 */
export function transitionFacilities(
  opening: Record<string, AirbaseState>,
  newDamages: FacilityDamage[],
  roundHours: number,
): Record<string, AirbaseState> {
  const result: Record<string, AirbaseState> = {};
  for (const [id, airbase] of Object.entries(opening)) {
    const copy: AirbaseState = { ...airbase, location: { ...airbase.location } };
    if (copy.status === "damaged") {
      const remaining = Math.max(0, copy.repairHoursRemaining - roundHours);
      copy.repairHoursRemaining = remaining;
      if (remaining === 0) {
        copy.status = "normal";
      }
    } else if (copy.status === "normal") {
      copy.repairHoursRemaining = 0;
    }
    result[id] = copy;
  }
  for (const damage of newDamages) {
    const target = result[damage.airbaseId];
    if (!target) continue;
    if (target.status === "destroyed") {
      continue;
    }
    if (damage.status === "destroyed" ||
        (damage.status === "damaged" && target.status === "normal") ||
        (damage.status === "damaged" && target.status === "damaged")) {
      target.status = damage.status;
      target.repairHoursRemaining = damage.status === "destroyed" ? 0 : Math.max(0, damage.repairHours);
    }
  }
  return result;
}

export function facilityStatusLabel(status: AirbaseStatus): string {
  return status === "normal" ? "正常" : status === "damaged" ? "受损" : "摧毁";
}
