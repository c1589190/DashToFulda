import { freezeOrders } from "../src/orders/index.js";
import {
  loadFixture,
  materializeScenarioOrders,
} from "./fixture-scenario.js";
import { signTrial } from "../src/simulation/signing.js";
import { runTrial } from "../src/simulation/trial.js";

export function buildSignedRound(roundIndex = 0) {
  const scenario = loadFixture();
  const round = scenario.rounds[roundIndex]!;
  const state = scenario.openingState;
  const materialized = materializeScenarioOrders(round);
  const frozenOrders = freezeOrders({
    campaignId: state.campaignId,
    turn: state.hour + roundIndex * 4,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
    tree: state.formations,
    assignments: state.commandAssignments,
  });
  const refereeInput = structuredClone(round.referee);
  const result = runTrial(state, frozenOrders, refereeInput, {
    trialId: `trial-r${roundIndex}`,
  });
  const signature = signTrial(result, { id: "gm-test", role: "gm" });
  return { scenario, round, state, frozenOrders, refereeInput, result, signature };
}
