import { resolve } from "node:path";
import { addReport } from "../src/intelligence/index.js";
import { loadScenario } from "../src/scenario/index.js";

export const ENGAGEMENT = {
  id: "eng-intel",
  startHour: 2,
  attackerUnit: "red-2nd-mech",
  defenderUnit: "blue-11acr",
};

export function baseState() {
  return structuredClone(loadScenario(resolve(process.cwd(), "assets")).openingState);
}

export function addValidReport(
  state: ReturnType<typeof baseState>,
  side: "red" | "blue",
  id: string,
  options: {
    observedAtHour?: number;
    availableAtHour?: number;
    deliveredAtHour?: number | null;
    validUntilHour?: number;
    targetUnitIds?: string[];
    linkKind?: "true" | "false-report";
  } = {},
) {
  const target =
    options.targetUnitIds ??
    (side === "red" ? ["blue-11acr"] : ["red-2nd-mech"]);
  return addReport(state, {
    side,
    reportId: id,
    intelUnitId: `intel-${id}`,
    observedAtHour: options.observedAtHour ?? 0,
    ...(options.availableAtHour !== undefined
      ? { availableAtHour: options.availableAtHour }
      : {}),
    description: `${side} 报告 ${id}`,
    estimatedPosition: { lon: 9.6, lat: 50.5, errorRadiusKm: 2 },
    recipients: [
      {
        seat: side === "red" ? "red:fulda" : "blue:fulda",
        availableAtHour: options.availableAtHour ?? 0,
        ...(options.deliveredAtHour !== undefined
          ? { deliveredAtHour: options.deliveredAtHour }
          : {}),
      },
    ],
    ...(options.validUntilHour !== undefined
      ? { validUntilHour: options.validUntilHour }
      : {}),
    targetUnitIds: target,
    linkKind: options.linkKind ?? "true",
  });
}

