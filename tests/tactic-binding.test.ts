import assert from "node:assert/strict";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { activeSeats, type SeatId } from "../src/model/types.js";
import { orderCandidateContentDigest } from "../src/orders/digest.js";
import { freezeOrders } from "../src/orders/freeze.js";
import type { OrderCandidate, OrderConfirmation } from "../src/orders/types.js";
import { bindTacticBeforeConfirmation, resolveFrozenTactic } from "../src/tactics/binding.js";
import { writeTacticResource } from "../src/tactics/resources.js";
import { parseTacticRules } from "../src/tactics/rules.js";
import { makeTempDir } from "./helpers.js";
import { buildTimelineRounds } from "./timeline-helpers.js";

const rules = parseTacticRules(JSON.parse(readFileSync("tests/fixtures/tactics-r2.json", "utf8")));
const seat = "blue:fulda" as const;

test("编制选择留在原事项中，版本进入确认摘要和冻结；上级改版与撤权不会改写已冻原令", () => {
  const saveDir = makeTempDir("tactics-binding");
  const state = buildTimelineRounds().openingState;
  state.combatRules = { $resource: "combat-rules", version: "R2", digest: "a".repeat(64), path: `resources/combat-rules/${"a".repeat(64)}.json` };
  const init = (seatId: SeatId): OrderCandidate => ({ id: `order-${seatId}`, campaignId: state.campaignId, turn: state.hour,
    seat: seatId, kind: "hold", units: [], preparedBy: { id: `dm-${seatId}`, role: "dm", seat: seatId } });
  const candidate: OrderCandidate = { ...init(seat), kind: "command", units: ["blue-11acr"],
    actions: [{ actionId: "move", type: "move", targetUnit: "blue-11acr", parameters: { routeLaneIds: ["a"] } }] };
  const access = { campaignId: state.campaignId, seat };
  const source = { id: "superior-sample", version: 1, priority: ["armor"] };
  const one = writeTacticResource(saveDir, { ...access, ownerSeat: "blue:hq", sharedWith: [seat], source, rules });
  const two = writeTacticResource(saveDir, { ...access, ownerSeat: "blue:hq", sharedWith: [seat], source: { ...source, version: 2 }, rules });
  const base = { saveDir, state, candidate, rules, actionId: "move" };
  const bind = (card: typeof one) => bindTacticBeforeConfirmation({ ...base, choices: { allowExplicit: false,
    superior: { authorityId: "blue:hq", selection: { card } } } });
  const before = bind(one), after = bind(two);
  const confirm = (order: OrderCandidate): OrderConfirmation => ({ candidateId: order.id,
    confirmedBy: order.preparedBy, decision: "confirm", contentDigest: orderCandidateContentDigest(order) });
  const others = activeSeats(state.formations).filter(row => row !== seat).map(init);
  const freeze = (order: OrderCandidate) => freezeOrders({ campaignId: state.campaignId, turn: state.hour,
    tree: state.formations, assignments: state.commandAssignments, candidates: [order, ...others], confirmations: [confirm(before), ...others.map(confirm)], state });
  const result = freeze(before).decisions[seat];
  assert.equal(result.actions?.length, 1);
  assert.deepEqual(result.actions?.[0]?.parameters?.routeLaneIds, ["a"]);
  const original = result.actions?.[0]?.parameters?.tacticBinding;
  assert.equal(resolveFrozenTactic(saveDir, original, rules, access)?.card.instructions.version, 1);
  assert.throws(() => freeze(after), { code: "STALE_CONFIRMATION" });
  assert.equal(resolveFrozenTactic(saveDir, undefined, rules, access), undefined);
  assert.throws(() => resolveFrozenTactic(saveDir, original, rules, { ...access, seat: "red:fulda" }), { code: "NEEDS_RULING" });
  assert.throws(() => bindTacticBeforeConfirmation({ ...base, choices: { allowExplicit: false }, explicit: { preset: "preserve" } }), { code: "NEEDS_RULING" });
  const forced = bindTacticBeforeConfirmation({ ...base, choices: { allowExplicit: true, mandatory: {
    authorityId: "scenario", selection: { preset: "balanced" },
  } }, explicit: { preset: "preserve" } });
  assert.equal(resolveFrozenTactic(saveDir, forced.actions?.[0]?.parameters?.tacticBinding, rules, access)?.binding.source, "mandatory");
  state.commandAssignments = { ...state.commandAssignments, "blue-11acr": "blue:hq" };
  assert.throws(() => bind(one), { code: "NEEDS_RULING" });
  assert.equal(resolveFrozenTactic(saveDir, original, rules, access)?.card.instructions.version, 1);
  unlinkSync(join(saveDir, one.path));
  assert.throws(() => resolveFrozenTactic(saveDir, original, rules, access), { code: "NEEDS_RULING" });
});
