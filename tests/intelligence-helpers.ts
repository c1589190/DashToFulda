import { resolve } from "node:path";
import { loadScenario } from "../src/scenario/index.js";
import type { IntelUnitSnapshot } from "../src/intelligence/index.js";

export function scenarioState() {
  return structuredClone(loadScenario(resolve(process.cwd(), "assets")).openingState);
}

export function snapshot(overrides: Partial<IntelUnitSnapshot> = {}): IntelUnitSnapshot {
  return {
    description: "合成敌情单位",
    confidence: "medium",
    lastObservedHour: 0,
    estimatedPosition: { lon: 9.6, lat: 50.5, errorRadiusKm: 2 },
    ...overrides,
  };
}
