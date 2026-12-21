import test from "node:test";
import assert from "node:assert/strict";
import { loadScenario } from "../../src/scenario/loader.js";
import { prepareReforgerRound } from "../../src/reforger/runtime.js";
import { prepareMobilizationRound } from "../../src/mobilization/prepare.js";
import { reinforcementOverview } from "../../src/simulation/reinforcement-entry.js";
import { unitReforgerView } from "../../src/reforger/projection.js";
import { renderMilitarySymbol, symbolBranch } from "../../src/orbat/symbols.js";
import type { CampaignState, OperationalUnit } from "../../src/model/campaign.js";
import type { RefereeInput } from "../../src/simulation/types.js";

function advance(state: CampaignState, endHour: number) {
  const runtime = prepareReforgerRound(
    state,
    { strikes: [], air: { shares: [], interceptions: [] }, r1: { events: [] } } as unknown as RefereeInput,
    { startHour: state.hour, endHour },
    { trialId: `south-extension-${endHour}`, scheduled: [] },
  )!;
  runtime.applyDueUpTo(state, endHour);
  runtime.finalize(state, endHour, "summary");
  state.hour = endHour;
}

test("南德新增捷军、历史兵种符号及第七支返德者换装", () => {
  const state = structuredClone(loadScenario().openingState);
  const unit = () => state.units["NATO-US1ID"] as OperationalUnit | undefined;
  const cs4 = ["WP-CS4ASUP","WP-CS4TD","WP-CS9TD","WP-CS3MRD","WP-CS15MRD"];
  const reserves = ["WP-CS13TD","WP-CS14TD","WP-CS16TD"];
  for (const id of [...cs4, ...reserves]) {
    assert.equal(state.commandAssignments[id], "red:south", id);
    assert.ok(state.units[id]?.personnel > 0, id);
  }
  assert.equal(state.commandAssignments["NATO-US1ID"], "blue:south");
  assert.equal(unit(), undefined);
  assert.equal((state.formations.nodes.find(n=>n.id==="NATO-US1ID")?.metadata?.offMap as {status?:string}|undefined)?.status, "reforger-pending");
  assert.equal(state.reforger?.recipients["NATO-US1ID"]?.arrivingHour, 96);
  assert.equal(state.reforger?.recipients["NATO-US1ID"]?.refitEndHour, 168);
  assert.equal(state.reforger?.recipients["NATO-US1ID"]?.availableHour, 192);
  assert.equal(state.units["NATO-US1IDF"]?.side, "blue");
  assert.equal(Object.values(state.units).filter(u=>!u.symbol?.arm).length, 0);
  assert.ok(new Set(Object.values(state.units).map(u=>u.symbol!.arm)).size > 5);
  for (const branch of ["air","airDefense","armor","artillery","engineer","signal","support","logistical","medical","missile"]) {
    if (branch === "logistical") continue;
    const node = {branch,echelon:"division" as const};
    assert.equal(symbolBranch(node),branch);
    if (branch !== "medical") assert.ok(renderMilitarySymbol(node).sidc);
  }
  assert.equal(state.units["WP-AIR-CAP"]?.symbol?.arm, "air");
  assert.equal(state.units["NATO-SAM"]?.symbol?.arm, "airDefense");
  const newAir = ["WP-CGF131","WP-CS10VA","WP-CS1FAD","WP-CS34FBD","WP-CS47RAP","WP-CSHELI","WP-CSTRANS","WP-CS3PVO","WP-CS2PVO","NATO-LTG61"];
  for (const id of newAir) {
    assert.ok(state.units[id], id);
    assert.equal(state.commandAssignments[id], id === "NATO-LTG61" ? "blue:south" : "red:south", id);
    assert.equal(state.units[id]!.symbol?.arm, "air", id);
  }
  assert.equal(state.commandAssignments["NATO-1CAG"], "blue:south");
  assert.equal(state.commandAssignments["NATO-2LWD"], "blue:south");
  assert.equal(state.commandAssignments["NATO-4LWD"], "blue:northag");
  for (const id of ["NATO-AIR-CAP","NATO-AIR-CAS","NATO-AIR-SPEC"]) assert.equal(state.commandAssignments[id],"blue:hq");
  for (const id of ["WP-AIR-CAP","WP-AIR-CAS","WP-AIR-SPEC"]) assert.equal(state.commandAssignments[id],"red:hq");
  assert.ok(Object.values(state.airbases).some(a=>a.users?.includes("NATO-LTG61")));
  assert.equal(Object.keys(state.airbases).length,110);
  assert.ok(state.airbases["NATO-BRE"]?.users?.includes("NATO-2LWD"));
  assert.equal(state.airbases["NATO-ING"]?.users?.includes("NATO-2LWD"),false);

  const reserveTable = {
    "WP-CS13TD": { initial: 4680, limit: 7800 },
    "WP-CS14TD": { initial: 4680, limit: 7800 },
    "WP-CS16TD": { initial: 1925, limit: 7700 },
  } as const;
  for (const [id, expected] of Object.entries(reserveTable)) {
    assert.equal(state.units[id]!.personnel, expected.initial, `${id} 初始人数`);
  }
  const reserveRows = Object.values(reserveTable);
  assert.equal(reserveRows.reduce((sum, item) => sum + item.initial, 0), 11285);
  assert.equal(reserveRows.reduce((sum, item) => sum + item.limit, 0), 23300);
  const clock = structuredClone(state);
  assert.equal(clock.units["WP-CS13TD"]!.personnel,4680);
  assert.equal(clock.units["WP-CS14TD"]!.personnel,4680);
  assert.equal(clock.units["WP-CS16TD"]!.personnel,1925);
  let after48 = { cs13: 0, cs16: 0 };
  for (const [from,to] of [[0,48],[48,72],[72,96]] as const) {
    const round=prepareMobilizationRound(clock,{}, {startHour:from,endHour:to})!;
    round.finalize(clock); clock.hour=to;
    if (to === 48) after48 = { cs13: clock.units["WP-CS13TD"]!.personnel, cs16: clock.units["WP-CS16TD"]!.personnel };
    if (to === 72) assert.equal(clock.units["WP-CS16TD"]!.personnel,7700);
  }
  assert.ok(after48.cs13 > 4680 && after48.cs13 < 7800);
  assert.ok(after48.cs16 > 1925 && after48.cs16 < 7700);
  for (const [id, expected] of Object.entries(reserveTable)) {
    assert.equal(clock.units[id]!.personnel, expected.limit, `${id} 上限人数`);
    assert.ok(expected.limit > expected.initial, `${id} 应完成补充`);
  }

  advance(state, 48);
  assert.equal(state.reforger?.recipients["NATO-US1ID"]?.arrived, false);
  assert.equal(unit(), undefined);
  advance(state, 96);
  const us = state.reforger!.recipients["NATO-US1ID"]!;
  assert.equal(us.arrived, true);
  assert.equal(unit()?.location.lat, 49.4875);
  assert.equal(unit()?.location.lon, 8.466);
  assert.equal(state.commandAssignments["NATO-US1ID"], "blue:hq");
  assert.equal(unit()?.equipment["m60-tank"] ?? 0, 0);
  advance(state, 132);
  const mid = unit()!.equipment["m60-tank"] ?? 0;
  assert.ok(mid > 0 && mid < 189, `H+132 tank issue ${mid}`);
  advance(state, 168);
  assert.equal(us.refitComplete, true);
  assert.equal(unit()?.equipment["m60-tank"], 189);
  assert.equal(unit()?.equipment["ah-1"] ?? 0, 0);
  advance(state, 192);
  assert.equal(unitReforgerView(state, "NATO-US1ID", 192)?.status, "available");
  assert.equal(unit()?.equipment["ah-1"], 36);
  assert.equal(unit()?.equipment["m109-155mm"], 36);
  assert.equal(reinforcementOverview(state).find(r=>r.unitId==="NATO-US1ID")?.arrived, true);
});
