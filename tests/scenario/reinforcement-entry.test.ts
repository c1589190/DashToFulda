import test from "node:test";
import assert from "node:assert/strict";
import { loadScenario } from "../../src/scenario/loader.js";
import { reinforcementSchedule } from "../../src/scenario/reinforcement-schedule.js";
import { enterReinforcements, reinforcementOverview } from "../../src/simulation/reinforcement-entry.js";
import { prepareReforgerRound } from "../../src/reforger/runtime.js";
import { projectPublicState } from "../../src/review/timeline.js";
import { initializeStore, loadPublishedCampaign } from "../../src/storage/campaign-store.js";
import { makeTempDir } from "../helpers.js";
import type { CampaignState } from "../../src/model/campaign.js";
import type { RefereeInput } from "../../src/simulation/types.js";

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
    { trialId: `entry-${endHour}`, scheduled: [] },
  )!;
  runtime.applyDueUpTo(state, endHour);
  runtime.finalize(state, endHour, "summary");
  state.hour = endHour;
  enterReinforcements(state, endHour);
}

test("正式开局增援至 H+312：六支返德者分批换装与 17 项旧增援回归", () => {
  const { openingState: state } = loadScenario();
  const plan = reinforcementOverview(state);
  assert.equal(plan.length, 24);
  assert.equal(plan.filter((item) => item.arrived).length, 0);
  assert.equal(state.units["NATO-4ID"], undefined);
  const saveDir = makeTempDir("entry");
  initializeStore(saveDir, state);
  const saved = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(saved.hour, 0);
  const recipients = ["NATO-4ID", "NATO-US3CSUP", "NATO-US3ACR", "NATO-US212FA", "NATO-US1CD", "NATO-US5MD", "NATO-US1ID"];
  for (let hour = 4; hour <= 312; hour += 4) {
    advance(saved, hour);
    const rows = reinforcementOverview(saved);
    assert.equal(rows.length, 24);
    for (const row of rows) {
      assert.equal(row.remaining, Math.max(0, row.hour - hour), row.unitId);
      if (recipients.includes(row.unitId)) {
        const recipient = saved.reforger!.recipients[row.unitId]!;
        assert.equal(row.arrived, hour >= recipient.arrivingHour, row.unitId);
        const rowRec = row as unknown as Record<string, unknown>;
        assert.equal(rowRec.arrivalHour, recipient.arrivingHour);
        assert.equal(rowRec.refitEndHour, recipient.refitEndHour);
        assert.equal(rowRec.availableHour, recipient.availableHour);
        if (!row.arrived) {
          assert.equal(saved.units[row.unitId], undefined);
          continue;
        }
      } else {
        assert.equal(row.arrived, row.hour <= hour, row.unitId);
        assert.equal((row as unknown as Record<string, unknown>).arrivalHour, undefined);
        if (!row.arrived) {
          assert.equal(saved.units[row.unitId], undefined);
          continue;
        }
      }
      const unit = saved.units[row.unitId]!;
      assert.equal(unit.side, row.side);
      assert.equal(saved.commandAssignments[row.unitId], `${row.side}:hq`);
      const expectedLocation =
        saved.reforger?.plan.recipients.find((item) => item.unitId === row.unitId)?.location ??
        saved.reinforcementPlan![row.unitId]!;
      assert.equal(unit.location.lon, expectedLocation.lon);
      assert.equal(unit.location.lat, expectedLocation.lat);
      if (!recipients.includes(row.unitId) || hour >= saved.reforger!.recipients[row.unitId]!.availableHour) {
        assert.ok(Object.keys(unit.equipment).length, row.unitId);
      }
    }
    if (hour === 48) {
      assert.equal(saved.units["NATO-4ID"]?.equipment["m60-tank"] ?? 0, 0);
      assert.equal(saved.units["NATO-US3CSUP"]?.equipment["m35-truck"] ?? 0, 0);
    }
    if (hour === 60) {
      assert.equal(saved.units["NATO-4ID"]?.equipment["m60-tank"], 130);
    }
  }
  assert.equal(saved.units["NATO-4ID"]!.equipment["m60-tank"], 260);
  assert.equal(saved.units["NATO-US5MD"]!.equipment["m60-tank"], 216);
  assert.equal(saved.units["WP-AIR-PVO"]!.equipment["su-15"], 42);
  assert.equal(projectPublicState(saved).units.length, 159);
  assert.equal(reinforcementOverview(saved).every((row) => row.arrived), true);
  for (const row of reinforcementOverview(saved)) {
    if (!recipients.includes(row.unitId)) {
      assert.equal(row.hour, reinforcementSchedule[row.unitId]!.hour);
    }
  }
  for (const [siteId, depot] of Object.entries(saved.reforger!.depots)) {
    for (const [model, item] of Object.entries(depot.models)) {
      assert.equal(item.initial, item.remaining + item.destroyed + item.alliedDrawn + item.reforgerIssued, `${siteId}/${model}`);
    }
  }
  saved.commandAssignments["NATO-US1CD"] = "blue:fulda";
  assert.deepEqual(enterReinforcements(saved, 316), []);
  assert.equal(reinforcementOverview(saved).find((row) => row.unitId === "NATO-US1CD")!.seat, "blue:fulda");
});
