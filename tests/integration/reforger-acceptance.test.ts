import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario } from "../../src/scenario/loader.js";
import { reinforcementSchedule } from "../../src/scenario/reinforcement-schedule.js";
import { prepareReforgerRound } from "../../src/reforger/runtime.js";
import { enterReinforcements, reinforcementOverview } from "../../src/simulation/reinforcement-entry.js";
import type { RefereeInput } from "../../src/simulation/types.js";
import type { CampaignState } from "../../src/model/campaign.js";

const RECIPIENTS = ["NATO-4ID", "NATO-US3CSUP", "NATO-US3ACR", "NATO-US212FA", "NATO-US1CD", "NATO-US5MD", "NATO-US1ID"];

function advance(state: CampaignState, endHour: number) {
  const referee = {
    strikes: [],
    air: { shares: [], interceptions: [] },
    r1: { events: [] },
  } as unknown as RefereeInput;
  const runtime = prepareReforgerRound(
    state,
    referee,
    { startHour: state.hour, endHour },
    { trialId: `accept-${endHour}`, scheduled: [] },
  )!;
  runtime.applyDueUpTo(state, endHour);
  const result = runtime.finalize(state, endHour, "summary");
  state.hour = endHour;
  return result;
}

test("5.3 正式剧本跑至 H+312：六支逐项时间、库存、17 项旧增援与旧档路径", () => {
  const scenario = loadScenario(resolve("assets"));
  let state = structuredClone(scenario.openingState);
  const reforger = state.reforger!;
  assert.equal(reforger.planVersion, "reforger-1980-v1");
  assert.equal(reinforcementOverview(state).length, 24);
  assert.equal(Object.keys(state.units).length, 135);
  const observed: Record<number, Record<string, {
    arrived: boolean;
    refitComplete: boolean;
    issued: Record<string, number>;
    equipment: Record<string, number>;
    location?: { lon: number; lat: number };
  }>> = {};
  const checkpointHours = new Set([48, 60, 72, 84, 96, 120, 144, 156, 168, 192, 216, 240, 288, 312]);
  for (const endHour of [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 148, 152, 156, 160, 164, 168, 172, 176, 180, 184, 188, 192, 196, 200, 208, 216, 224, 232, 240, 248, 256, 264, 272, 280, 288, 296, 304, 312]) {
    advance(state, endHour);
    enterReinforcements(state, endHour);
    if (checkpointHours.has(endHour)) {
      observed[endHour] = {};
      for (const unitId of RECIPIENTS) {
        const recipient = state.reforger!.recipients[unitId]!;
        observed[endHour]![unitId] = {
          arrived: recipient.arrived,
          refitComplete: recipient.refitComplete,
          issued: { ...recipient.issued },
          equipment: { ...(state.units[unitId]?.equipment ?? {}) },
          location: state.units[unitId]?.location,
        };
      }
    }
  }
  assert.equal(state.hour, 312);
  // Personnel arrival and zero prepositioned equipment at arrival.
  assert.equal(observed[48]!['NATO-4ID']!.arrived, true);
  assert.equal(observed[48]!['NATO-US3CSUP']!.arrived, true);
  assert.equal((observed[48]!['NATO-4ID']!.equipment as Record<string, number>)["m60-tank"] ?? 0, 0);
  assert.equal((observed[48]!['NATO-US3CSUP']!.equipment as Record<string, number>)["m35-truck"] ?? 0, 0);
  assert.equal(observed[48]!['NATO-US3ACR']!.arrived, false);
  // 4ID H+60 full-share time progression and H+72 completion.
  assert.equal((observed[60]!['NATO-4ID']!.issued as Record<string, number>)["m60-tank"], 130);
  assert.equal((observed[60]!['NATO-4ID']!.equipment as Record<string, number>)["m60-tank"], 130);
  assert.equal((observed[72]!['NATO-4ID']!.issued as Record<string, number>)["m60-tank"], 260);
  assert.equal(observed[72]!['NATO-US3ACR']!.arrived, true);
  assert.equal((observed[72]!['NATO-US3ACR']!.equipment as Record<string, number>)["m60-tank"] ?? 0, 0);
  // US3CSUP finishes refit at H+84; US3ACR at H+144.
  assert.equal(observed[84]!['NATO-US3CSUP']!.refitComplete, true);
  assert.deepEqual(
    observed[84]!['NATO-US3CSUP']!.issued,
    reforger.plan.recipients.find((item) => item.unitId === "NATO-US3CSUP")!.channels.prepositioned,
  );
  assert.equal(observed[144]!['NATO-US3ACR']!.refitComplete, true);
  assert.equal(observed[168]!['NATO-US5MD']!.arrived, true);
  for (const unitId of RECIPIENTS) {
    const recipientPlan = reforger.plan.recipients.find((item) => item.unitId === unitId)!;
    assert.ok(recipientPlan);
    assert.equal(observed[312]![unitId]!.refitComplete, true, unitId);
    assert.deepEqual(observed[312]![unitId]!.issued, recipientPlan.channels.prepositioned, unitId);
    const actual = observed[312]![unitId]!.equipment as Record<string, number>;
    for (const [model, target] of Object.entries(recipientPlan.target)) {
      assert.equal(actual[model] ?? 0, target, `${unitId}/${model}`);
    }
    // Each unit arrived at its historical plan time and remained at its receiving location.
    assert.deepEqual(observed[312]![unitId]!.location, {
      lon: recipientPlan.location.lon,
      lat: recipientPlan.location.lat,
    });
  }
  // Depot conservation and 120% surplus remain after all six draw full targets.
  for (const [siteId, depot] of Object.entries(state.reforger!.depots)) {
    for (const [model, item] of Object.entries(depot.models)) {
      assert.equal(item.initial, item.remaining + item.destroyed + item.alliedDrawn + item.reforgerIssued, `${siteId}/${model}`);
    }
  }
  const groupModelRecords = state.reforger!.reconciliation.filter((item) => item.scope === "group");
  const modelTarget = (model: string) =>
    state.reforger!.plan.recipients.reduce(
      (sum, item) => sum + (item.channels.prepositioned[model] ?? 0),
      0,
    );
  for (const record of groupModelRecords) {
    const remaining = Object.values(state.reforger!.depots).reduce(
      (sum, depot) => sum + (depot.models[record.model]?.remaining ?? 0),
      0,
    );
    assert.equal(remaining, record.depotInitial! - modelTarget(record.model), record.model);
  }
  // 24 reinforcement rows: seven reforger recipients + other 17 legacy schedule untouched.
  const rows = reinforcementOverview(state);
  assert.equal(rows.length, 24);
  assert.equal(rows.filter((row) => RECIPIENTS.includes(row.unitId)).length, 7);
  for (const row of rows) {
    assert.equal(row.arrived, true, row.unitId);
    if (RECIPIENTS.includes(row.unitId)) {
      const planRow = state.reforger!.plan.recipients.find((item) => item.unitId === row.unitId)!;
      assert.equal(row.hour, planRow.availableHour, row.unitId);
    } else {
      assert.equal(row.hour, reinforcementSchedule[row.unitId]!.hour, row.unitId);
      assert.equal((row as unknown as Record<string, unknown>).arrivalHour, undefined);
    }
  }
  for (const unitId of RECIPIENTS) {
    assert.equal(state.commandAssignments[unitId], "blue:hq");
  }
  assert.equal(Object.keys(state.units).length, 135 + 24);

  // Old save / old scenario path without reforger field still uses legacy issue table.
  const legacyState = structuredClone(scenario.openingState);
  delete legacyState.reforger;
  legacyState.hour = 0;
  legacyState.reinforcementPlan = undefined;
  const oldArrived = enterReinforcements(legacyState, 96);
  assert.equal(oldArrived.some((item) => item.unitId === "NATO-4ID"), true);
  assert.equal(legacyState.units["NATO-4ID"]?.equipment["m60-tank"], 260);
  assert.equal(legacyState.reforger, undefined);
});
