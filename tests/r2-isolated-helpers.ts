import { readFileSync } from "node:fs";
import { bindTacticBeforeConfirmation } from "../src/tactics/binding.js";
import { parseTacticRules } from "../src/tactics/rules.js";
import { activeSeats } from "../src/model/types.js";
import type { CampaignState } from "../src/model/campaign.js";
import { freezeOrders } from "../src/orders/freeze.js";
import type { OrderCandidate } from "../src/orders/types.js";
import type { R2IsolatedEncounter } from "../src/simulation/r2-isolated-round.js";

export const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/${name}.json`, "utf8"));
export const a = "blue-11acr", b = "red-1st-armor";
const commands = { "blue:fulda": a, "red:fulda": b } as Record<string, string>;

export function freeze(state: CampaignState, options: { advance?: boolean; air?: boolean; preset?: string; hold?: boolean;
  tactics?: unknown; withdraw?: string; routeLaneIds?: string[] } = {}) {
  const candidates: OrderCandidate[] = activeSeats(state.formations).map(seat => {
    const id = commands[seat];
    const active = id === a && !options.hold;
    const air = seat === "blue:hq" && options.air;
    const candidate: OrderCandidate = { id: `${seat}-${state.hour}`, preparedBy: { id: seat, role: "dm", seat }, campaignId: state.campaignId, turn: state.hour, seat,
      kind: id ? "command" : "hold", units: id ? [id] : [],
      ...(air ? { airOrders: [{ shareId: "cas", mission: "close-support", theater: "fulda", baseId: "blue-fulda-ab", sorties: 5 }] } : {}),
      ...(id ? { actions: [{ actionId: id, type: active ? options.advance ? "advance" : "attack" : "hold", targetUnit: id,
        ...(active && options.air ? { shareIds: ["cas"] } : {}), parameters: active ? { engagementAuthorization: "active",
          ...(options.advance ? { routeLaneIds: options.routeLaneIds ?? ["east"] } : {}) } : {} }] } : {}) };
    if (id && id === options.withdraw) candidate.actions = [{ actionId: "withdraw", type: "withdraw", targetUnit: id,
      parameters: { routeLaneIds: ["east"] } }];
    return active && options.preset ? bindTacticBeforeConfirmation({ candidate, saveDir: "", state, actionId: a,
      rules: parseTacticRules(options.tactics ?? fixture("tactics-r2")), choices: { allowExplicit: true }, explicit: { preset: options.preset } }) : candidate;
  });
  return freezeOrders({ campaignId: state.campaignId, turn: state.hour, tree: state.formations, assignments: state.commandAssignments,
    candidates, confirmations: candidates.map(row => ({ candidateId: row.id, confirmedBy: row.preparedBy, decision: "confirm" })), state });
}

export function components(state: CampaignState) {
  const data = fixture("combat-power").components;
  const equipment = data[0].value;
  equipment.models.tank = { ...equipment.models["demo-ifv"], crew: 1 };
  equipment.templates.vehicle.vector = { antiArmor: 0, infantry: 2, airDefense: 0, defense: 1, breakthrough: 1, fireSupport: 0.8 };
  const personnel = data[1].value;
  personnel.defaultTraining = { level: 1, progress: 0 };
  personnel.templates.mechanizedInfantry.vector = { antiArmor: 0, infantry: 0, airDefense: 0, defense: 0, breakthrough: 0, fireSupport: 0 };
  for (const node of state.formations.nodes) if ([a, b].includes(node.id)) node.type = "mechanizedInfantry";
  return data;
}

export function contact(state: CampaignState): R2IsolatedEncounter {
  const id = `synthetic-${state.hour}`;
  const fromSecond = state.hour * 3600, toSecond = fromSecond + 120;
  const party = (deploymentId: string, side: "blue" | "red"): R2IsolatedEncounter["a"] => ({
    deploymentId, actionId: deploymentId, seat: `${side}:fulda`, evidence: { observedFireFraction: 1 },
  });
  return { id, contact: { fromSecond, toSecond }, fire: { basisRef: id, knownSecond: fromSecond }, scene: "plain", intensity: { intent: "probe" },
    a: party(a, "blue"), b: party(b, "red"), delay: { actionId: b, secondsRequired: 120 } };
}

export const lane = () => ({ id: "east", from: { lon: 9.64, lat: 50.56 }, to: { lon: 9.66, lat: 50.56 }, passable: true, durationSeconds: 1200,
  access: { side: "blue", transit: "on-road", arrival: "destination", normalCapacity: 3,
    graph: { revision: "new-road", coverage: { supply: true, withdrawal: true }, lanes: [],
      nodes: [{ id: "on-road", depotCapacity: 1, withdrawalExit: true }, { id: "destination", depotCapacity: 0, withdrawalExit: true }] } } });
