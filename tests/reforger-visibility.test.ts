import test from "node:test";
import assert from "node:assert/strict";
import { projectR1ForSeat } from "../src/review/r1-projection.js";
import { projectPublicState } from "../src/review/timeline.js";
import { commandableUnitsForSeat } from "../src/runtime/briefing.js";
import { mobilizationReferee } from "./mobilization-helpers.js";
import { assertConservation, makePlan, makeState, runRound } from "./reforger-helpers.js";

test("4.3 己方按权限查看余额与领装进度，敌方仅知库址且报告/导出不泄露", () => {
  const plan = makePlan({
    recipients: makePlan().recipients.map((recipient, index) => ({
      ...recipient,
      arrivalHour: index === 0 ? 0 : 2,
      refitEndHour: 8,
      assemblyHour: 10,
      availableHour: 10,
      airliftDeliveryHour: 10,
    })),
  });
  const state = makeState(plan);
  state.campaignId = "fulda-1980";
  const { result } = runRound(state, mobilizationReferee(state), { trialId: "vis-r0" });
  const after = result.candidateState;
  assertConservation(after);
  assert.equal(after.reforger!.recipients.ua!.issued.tank, 50);
  assert.equal(after.reforger!.recipients.ub!.issued.tank, 33);
  const blue = projectR1ForSeat(after, "blue:hq", 4);
  const blueReforger = blue.reforger as Record<string, unknown>;
  assert.ok(Array.isArray(blueReforger.depots));
  assert.equal((blueReforger.depots as unknown[]).length, 5);
  assert.equal((blueReforger.models as Array<Record<string, number>>)[0]!.initialTotal, 240);
  assert.equal((blueReforger.models as Array<Record<string, number>>)[0]!.targetTotal, 200);
  assert.equal((blueReforger.models as Array<Record<string, number>>)[0]!.remaining, 157);
  assert.equal((blueReforger.models as Array<Record<string, number>>)[0]!.coveragePercent, 78.5);
  assert.equal((blueReforger.models as Array<Record<string, number>>)[0]!.remainingOfInitialPercent, 65.4);
  const unitA = blue.ownUnits.find((unit) => unit.id === "ua")!;
  const view = unitA.reforger as Record<string, unknown>;
  assert.equal(view.status, "refit");
  assert.equal(view.refitEndHour, 8);
  const issued = view.issued as Record<string, number>;
  assert.equal(issued.tank, 50);
  assert.equal(view.mobilizationAllowed, false);
  assert.equal(view.actionAllowed, false);
  const model = (view.models as Array<Record<string, unknown>>).find((item) => item.model === "tank")!;
  assert.equal(model.target, 100);
  assert.equal(model.issued, 50);
  assert.equal(model.issuedPercent, 50);
  assert.equal(model.actual, 50);

  const red = projectR1ForSeat(after, "red:hq", 4);
  const redReforger = red.reforger as Record<string, unknown>;
  assert.deepEqual(Object.keys(redReforger).sort(), ["planVersion", "side", "sites"]);
  assert.equal(Array.isArray(redReforger.sites), true);
  const redText = JSON.stringify(red);
  assert.equal(redText.includes("remaining"), false);
  assert.equal(redText.includes("issued"), false);
  assert.equal(redText.includes("targets"), false);
  assert.equal(redText.includes("shortage"), false);
  assert.equal(redText.includes("warehouseCount"), false);
  for (const unit of red.ownUnits) assert.equal("reforger" in unit, false);

  const publicState = projectPublicState(after);
  assert.equal(publicState.reforgerSites?.length, 5);
  const publicText = JSON.stringify(publicState);
  assert.equal(publicText.includes("depots"), false);
  assert.equal(publicText.includes("issued"), false);
  assert.equal(publicText.includes("shortageReason"), false);
  const publicReinforcement = publicState.reinforcements?.find((row) => row.unitId === "ua");
  assert.ok(publicReinforcement);
  assert.equal("issued" in publicReinforcement!, false);
  assert.equal("phase" in publicReinforcement!, false);

  const blueReport = result.r1!.reports.find((report) => report.side === "blue")!;
  const redReport = result.r1!.reports.find((report) => report.side === "red")!;
  assert.equal(blueReport.facts.some((fact) => fact.kind === "own-reforger"), true);
  assert.equal(redReport.facts.some((fact) => fact.kind === "own-reforger"), false);
  assert.equal(JSON.stringify(redReport).includes("NATO-4ID"), false);
  assert.equal(JSON.stringify(result.r1!.seatProjections?.["red:hq"]).includes("remaining"), false);
  const blueCommandable = commandableUnitsForSeat(after, "blue:hq");
  assert.equal(blueCommandable.some((unit) => unit.id === "ua" && unit.reforger !== undefined), true);
  const redCommandable = commandableUnitsForSeat(after, "red:hq");
  assert.equal(redCommandable.some((unit) => unit.reforger !== undefined), false);
});
