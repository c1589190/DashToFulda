import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario } from "./fixture-scenario.js";
import { addReport, applyCorrection, intelligenceQuery } from "../src/intelligence/index.js";
import { runR1GroundPhase } from "../src/simulation/ground-phase.js";
import { closeSupportBonus } from "../src/simulation/r1-engagement.js";
import { checkTrialIntensity, INTENSITY_LEVELS } from '../src/simulation/r1-intensity.js';
import { TrialError } from "../src/simulation/errors.js";
import { digestOf } from "../src/storage/digest.js";
import type { RefereeInput, FrozenAirShare } from "../src/simulation/types.js";

const RULES = { version: "R1", air: { closeSupportStepSorties: 10, closeSupportStepBonus: 0.1, closeSupportCap: 0.3 } };

function baseScenario() {
  return loadScenario(resolve(process.cwd(), "assets"));
}

function setupState() {
  const state = structuredClone(baseScenario().openingState);
  state.units["red-1st-armor"]!.location = { lon: 9.9, lat: 50.6 };
  state.units["blue-11acr"]!.location = { lon: 9.9, lat: 50.6 };
  for (const id of ["red-1st-armor", "blue-11acr"]) {
    const unit = state.units[id]!;
    unit.personnel = 30;
    unit.equipment = { tank: 10 };
    unit.losses = { personnel: 0, equipment: {} };
    unit.baseCombatPower = 100;
    unit.initialCombatPower = 100;
    unit.morale = "high";
    unit.equipmentWeights = { tank: 3 };
    const node = state.formations.nodes.find((item) => item.id === id)!;
    node.direct = {
      personnel: { status: "known", value: 30 },
      equipment: { tank: { status: "known", value: 10 } },
    };
  }
  return addReport(state, {
    side: "blue",
    reportId: "O1",
    intelUnitId: "intel-o1",
    observedAtHour: 0.1,
    availableAtHour: 0.1,
    description: "红方装甲单位接近",
    estimatedPosition: { lon: 9.9, lat: 50.6, errorRadiusKm: 1 },
    recipients: [{ seat: "blue:fulda", availableAtHour: 0.25 }],
    validUntilHour: 4,
    targetUnitIds: ["red-1st-armor"],
  }).state;
}

function share(id: string, side: "red" | "blue", sorties: number): FrozenAirShare {
  return {
    shareId: id,
    side,
    theater: "fulda",
    mission: "close-support",
    sorties,
    baseId: side === "blue" ? "blue-fulda-ab" : "red-werra-ab",
    coefficient: 1,
    effectiveSorties: sorties,
    consumed: false,
    consumedPhase: null,
  };
}

function refereeWith(engagements: unknown[]): RefereeInput {
  return {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    air: { adjudication: { superiority: { fulda: "blue", northag: "red" }, availableSorties: { red: 30, blue: 30 } }, shares: [] },
    ground: { movements: [], engagements } as never,
    strikes: [],
    rulesVersion: "R1",
    rulesDigest: digestOf(RULES),
    rules: RULES,
    r1: { rulings: [], events: [] },
  } as RefereeInput;
}

function intensitySample(extra: Record<string,unknown>) {
  const state=setupState();
  for (const id of ['red-1st-armor','blue-11acr']) {
    state.units[id]!.personnel=1000;
    state.formations.nodes.find(n=>n.id===id)!.direct.personnel.value=1000;
  }
  const exposure={personnel:1000,equipment:{tank:10}};
  const ref=refereeWith([{id:'I1',theater:'fulda',attackerUnit:'red-1st-armor',defenderUnit:'blue-11acr',
    startHour:1,endHour:3,baseLossRate:.1,attackerExposure:exposure,defenderExposure:exposure,
    dice:[3,4],terrain:'clear',outcome:'encounter',...extra}]);
  return {ref,run:()=>runR1GroundPhase(state,ref,{startHour:0,endHour:4},new Map(),{},{}).engagements[0]!};
}

test('同骰四档，双方共用烈度但各用自己的损率；连续接触按余量扣账',()=>{
  const single=[],double=[];
  for(const level of INTENSITY_LEVELS){
    const intensity={level,reason:'合成测试，核对续战'};
    const {ref,run}=intensitySample({intensity,defenderLossRate:.2});
    checkTrialIntensity(ref);
    const output=run();
    const loss=output.combatants![0]!.loss.personnel;
    single.push(loss);
    assert.equal(output.combatants![1]!.loss.personnel,loss*2);
    const left={personnel:1000-loss,equipment:{}};
    const next=intensitySample({intensity,segments:[{startHour:1,endHour:2},
      {startHour:2,endHour:3,attackerExposure:left,defenderExposure:left}]}).run();
    double.push(next.combatants![0]!.loss.personnel);
  }
  assert.deepEqual(single,[100,115,140,170]);
  assert.deepEqual(double,[190,217,260,311]);
});

test('烈度只取一档，具名修正只计一次，取整前拒绝超额',()=>{
  const intensity={level:'high',reason:'多批次持续接续'};
  const sample=intensitySample({intensity,attackerModifiers:{special:1.2}}).run();
  assert.equal(sample.combatants![0]!.loss.personnel,168);
  assert.equal(sample.combatants![0]!.loss.equipment.tank,2);
  assert.equal(intensitySample({intensity,segments:[{startHour:1,endHour:3,intensity:{level:'low',reason:'短暂接触'}}]}).run().combatants![0]!.loss.personnel,100);
  assert.throws(()=>checkTrialIntensity(intensitySample({}).ref),{code:'NEEDS_RULING'});
  for (const extra of [{attackerModifiers:[1.5]},{attackerModifiers:{intensity:1.5}},
    {attackerModifiers:{smoke:1.1},segments:[{startHour:1,endHour:3,attackerModifiers:{Smoke:1.3}}]},
    {intensity:{level:'extreme',reason:'  '}},{intensity:{...intensity,multiplier:2}},{noLoss:true}]) {
    assert.throws(()=>intensitySample({intensity,...extra}).run(),{code:'INVALID_REFEREE_INPUT'});
  }
  assert.throws(()=>intensitySample({intensity,baseLossRate:.715,attackerExposure:{personnel:1}}).run(),{code:'INVALID_LOSS'});
});

test("B2 近援同口径、情报去重与双方损失/累计加权战力", () => {
  assert.equal(closeSupportBonus(5, { stepSorties: 10, stepBonus: 0.1, cap: 0.3 }), 0);
  assert.equal(closeSupportBonus(10, { stepSorties: 10, stepBonus: 0.1, cap: 0.3 }), 0.1);
  assert.equal(closeSupportBonus(35, { stepSorties: 10, stepBonus: 0.1, cap: 0.3 }), 0.3);

  const state = setupState();
  const shareIndex = new Map([["S1", share("S1", "blue", 5)]]);
  const engagement = {
    id: "E1",
    theater: "fulda",
    attackerUnit: "red-1st-armor",
    defenderUnit: "blue-11acr",
    shareIds: ["S1"],
    startHour: 1,
    endHour: 2,
    baseLossRate: 0.1,
    dice: [2, 5],
    terrain: "clear",
    outcome: "encounter",
    locationsHeld: true,
    intelligence: {
      red: { level: "I0" },
      blue: { level: "I2", reportIds: ["O1@v1"] },
      effects: [{ side: "blue", type: "first-discovery" }],
    },
    reports: [
      {
        side: "blue",
        reportId: "O2",
        intelUnitId: "intel-o1",
        observedAtHour: 2,
        availableAtHour: 2,
        description: "富尔达交战后的更新",
        estimatedPosition: { lon: 9.9, lat: 50.6, errorRadiusKm: 1 },
        recipients: [
          { seat: "blue:fulda", availableAtHour: 2 },
          { seat: "blue:hq", availableAtHour: 3 },
        ],
        targetUnitIds: ["red-1st-armor"],
        source: { type: "battle" },
      },
    ],
  };
  const outcome = runR1GroundPhase(state, refereeWith([engagement]), { startHour: 0, endHour: 4 }, shareIndex, {}, {});
  const result = outcome.engagements[0]! as typeof outcome.engagements[number] & {
    support?: Array<{ side: string; effectiveSorties: number; bonus: number }>;
    lossSegments?: Array<Record<string, unknown>>;
    ratio?: number;
    dice?: { dice: [number, number]; modifier: number };
  };
  assert.equal(result.combatants?.[0]?.before.personnel, 30);
  assert.equal(result.combatants?.[0]?.loss.personnel, 3);
  assert.equal(result.combatants?.[0]?.loss.equipment.tank, 1);
  assert.equal(result.combatants?.[1]?.loss.personnel, 3);
  assert.equal(result.combatants?.[1]?.loss.equipment.tank, 1);
  assert.equal(state.units["red-1st-armor"]?.personnel, 27);
  assert.equal(state.units["red-1st-armor"]?.equipment.tank, 9);
  assert.equal(state.units["blue-11acr"]?.personnel, 27);
  assert.equal(state.r1?.units?.["red-1st-armor"]?.baseCombatPower, 90);
  assert.equal(state.r1?.units?.["blue-11acr"]?.baseCombatPower, 90);
  assert.equal(result.intelligence?.advantage.side, "blue");
  assert.equal(result.intelligence?.advantage.rating, "clear");
  assert.equal(result.support?.[0]?.effectiveSorties, 5);
  assert.equal(result.support?.[0]?.bonus, 0);
  assert.equal(shareIndex.get("S1")?.consumed, true);
  assert.equal(shareIndex.get("S1")?.consumedPhase, "3B");
  assert.deepEqual(outcome.consumedShareIds, ["S1"]);
  assert.equal((result.lossSegments ?? []).length >= 1, true);
  assert.equal(intelligenceQuery(state, { side: "blue", seat: "blue:fulda", atHour: 2 }).reports.some((r) => r.reportId === "O2"), true);
  assert.equal(intelligenceQuery(state, { side: "blue", seat: "blue:hq", atHour: 2.5 }).reports.some((r) => r.reportId === "O2"), false);
  assert.equal(intelligenceQuery(state, { side: "blue", seat: "blue:hq", atHour: 3 }).reports.some((r) => r.reportId === "O2"), true);
});

test("B2a 同一观察重复效果与已更正版本引用被拒绝", () => {
  const state = setupState();
  const duplicateEffects = {
    id: "E-dup",
    theater: "fulda",
    attackerUnit: "red-1st-armor",
    defenderUnit: "blue-11acr",
    startHour: 1,
    endHour: 2,
    baseLossRate: 0.1,
    dice: [2, 5],
    intelligence: {
      red: { level: "I0" },
      blue: { level: "I2", reportIds: ["O1@v1"] },
      effects: [
        { side: "blue", type: "first-discovery", resource: "O1@v1" },
        { side: "blue", type: "loss-multiplier", resource: "O1@v1" },
      ],
    },
  };
  assert.throws(
    () => runR1GroundPhase(state, refereeWith([duplicateEffects]), { startHour: 0, endHour: 4 }, new Map(), {}, {}),
    (error: unknown) => error instanceof TrialError && error.code === "DUPLICATE_ADVANTAGE_EFFECT",
  );
  assert.equal(state.units["red-1st-armor"]?.personnel, 30);

  const correctedState = setupState();
  applyCorrection(correctedState, {
    reportId: "O1",
    side: "blue",
    correctedAtHour: 0.5,
    correctionKind: "update",
    description: "更正：位置变化",
  });
  const oldCitation = {
    id: "E-old",
    theater: "fulda",
    attackerUnit: "red-1st-armor",
    defenderUnit: "blue-11acr",
    startHour: 1,
    endHour: 2,
    baseLossRate: 0.1,
    dice: [2, 5],
    intelligence: {
      red: { level: "I0" },
      blue: { level: "I2", reportIds: ["O1@v1"] },
    },
  };
  assert.throws(
    () => runR1GroundPhase(correctedState, refereeWith([oldCitation]), { startHour: 0, endHour: 4 }, new Map(), {}, {}),
    (error: unknown) => error instanceof TrialError && error.code === "INTEL_REPORT_SUPERSEDED",
  );
});

test("B2 连续交战暴露超额与时段重叠被拒绝，分段与零损失保留记录", () => {
  const state = setupState();
  const first = {
    id: "E-first",
    theater: "fulda",
    attackerUnit: "red-1st-armor",
    defenderUnit: "blue-11acr",
    startHour: 1,
    endHour: 2,
    baseLossRate: 0.1,
    dice: [2, 5],
    intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
  };
  const second = {
    id: "E-second",
    theater: "fulda",
    attackerUnit: "red-1st-armor",
    defenderUnit: "blue-11acr",
    startHour: 2,
    endHour: 3,
    baseLossRate: 0.1,
    dice: [2, 5],
    attackerExposure: { personnel: 30 },
    defenderExposure: { personnel: 30 },
    intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
  };
  assert.throws(
    () => runR1GroundPhase(structuredClone(state), refereeWith([first, second]), { startHour: 0, endHour: 4 }, new Map(), {}, {}),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_LOSS",
  );
  const overlapping = structuredClone(second);
  overlapping.startHour = 1.9;
  overlapping.attackerExposure = { personnel: 27 };
  overlapping.defenderExposure = { personnel: 27 };
  assert.throws(
    () => runR1GroundPhase(structuredClone(state), refereeWith([first, overlapping]), { startHour: 0, endHour: 4 }, new Map(), {}, {}),
    (error: unknown) =>
      error instanceof TrialError &&
      (error.code === "INVALID_LOSS" ||
        error.code === "INVALID_REFEREE_INPUT" ||
        error.code === "DUPLICATE_ENGAGEMENT"),
  );
  const validSecond: Record<string, unknown> = {
    ...structuredClone(second),
    attackerExposure: { personnel: 27, equipment: { tank: 9 } },
    defenderExposure: { personnel: 27, equipment: { tank: 9 } },
  };
  const ok = runR1GroundPhase(structuredClone(state), refereeWith([first, validSecond]), { startHour: 0, endHour: 4 }, new Map(), {}, {});
  assert.equal(ok.engagements.length, 2);
  assert.equal(state.units["red-1st-armor"]?.personnel, 30);

  const zeroState = setupState();
  zeroState.units["red-1st-armor"]!.personnel = 5;
  zeroState.units["red-1st-armor"]!.equipment = { tank: 4 };
  zeroState.units["blue-11acr"]!.personnel = 5;
  zeroState.units["blue-11acr"]!.equipment = { tank: 4 };
  const zero = runR1GroundPhase(
    zeroState,
    refereeWith([
      {
        id: "E-zero",
        theater: "fulda",
        attackerUnit: "red-1st-armor",
        defenderUnit: "blue-11acr",
        startHour: 1,
        endHour: 2,
        baseLossRate: 0.1,
        dice: [2, 5],
        intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
    {},
  );
  const zeroEng = zero.engagements[0]!;
  assert.equal(zeroEng.combatants?.[0]?.loss.personnel, 0);
  assert.equal(zeroEng.combatants?.[0]?.loss.equipment.tank ?? 0, 0);
  assert.equal(zeroState.units["red-1st-armor"]?.personnel, 5);

  const splitState = setupState();
  const split = runR1GroundPhase(
    splitState,
    refereeWith([
      {
        id: "E-split",
        theater: "fulda",
        attackerUnit: "red-1st-armor",
        defenderUnit: "blue-11acr",
        startHour: 0.5,
        endHour: 2.5,
        baseLossRate: 0.1,
        dice: [2, 5],
        intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
        segments: [
          { segmentId: "s1", startHour: 0.5, endHour: 1.5, attackerExposure: { personnel: 10, equipment: { tank: 10 } }, defenderExposure: { personnel: 10, equipment: { tank: 10 } } },
          { segmentId: "s2", startHour: 1.5, endHour: 2.5, attackerExposure: { personnel: 9, equipment: { tank: 9 } }, defenderExposure: { personnel: 9, equipment: { tank: 9 } } },
        ],
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
    {},
  );
  const splitEng = split.engagements[0] as typeof split.engagements[number] & { lossSegments?: Array<{ segmentId: string; dice?: { dice: number[] } }> };
  assert.equal(splitEng.lossSegments?.length, 4);
  assert.equal(splitState.units["red-1st-armor"]?.personnel, 28);
  assert.equal(splitState.units["red-1st-armor"]?.equipment.tank, 8);
});

test('战局加成按阵营作用于交战有效战力，与地形相乘且不叠加到下一场', () => {
  const state = setupState();
  state.groundPowerBonusPct = { red: 25, blue: 20 };
  const engagements = [1, 2].map(startHour => ({
    id: `bonus-${startHour}`, theater: 'fulda', startHour, endHour: startHour + 1,
    attackerUnit: 'red-1st-armor', defenderUnit: 'blue-11acr',
    terrain: 'urban', noLoss: true,
    intelligence: { red: { level: 'I0' }, blue: { level: 'I0' } },
  }));
  const result = runR1GroundPhase(state, refereeWith(engagements), { startHour: 0, endHour: 4 }, new Map(), {}, {});
  assert.equal(result.engagements.length, 2);
  for (const event of result.engagements) {
    const eng = event as typeof event & { attackerPower: number; defenderPower: number; ratio: number };
    assert.equal(eng.attackerPower, 125);
    assert.equal(eng.defenderPower, 180);
    assert.equal(eng.ratio, 125 / 180);
  }
});

test("B2 地形防御修正与无攻方投入/无守军分支", () => {
  const state = setupState();
  const outcome = runR1GroundPhase(
    state,
    refereeWith([
      {
        id: "E-terrain",
        theater: "fulda",
        attackerUnit: "red-1st-armor",
        defenderUnit: "blue-11acr",
        startHour: 1,
        endHour: 2,
        baseLossRate: 0.1,
        dice: [2, 5],
        terrain: "urban",
        attackerMultipliers: { training: 1 },
        defenderMultipliers: { training: 1 },
        intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
      },
    ]),
    { startHour: 0, endHour: 4 },
    new Map(),
    {},
    {},
  );
  const eng = outcome.engagements[0]! as typeof outcome.engagements[number] & {
    attackerPower?: number;
    defenderPower?: number;
    ratio?: number;
  };
  assert.equal(eng.attackerPower, 100);
  assert.equal(eng.defenderPower, 150);
  assert.ok(eng.ratio !== undefined && Math.abs(eng.ratio - 100 / 150) < 1e-9);

  const noAttackState = setupState();
  noAttackState.units["red-1st-armor"]!.personnel = 0;
  assert.throws(
    () =>
      runR1GroundPhase(
        noAttackState,
        refereeWith([
          {
            id: "E-no-attack",
            theater: "fulda",
            attackerUnit: "red-1st-armor",
            defenderUnit: "blue-11acr",
            startHour: 1,
            endHour: 2,
            attackerExposure: { personnel: 0 },
            defenderExposure: { personnel: 10 },
            baseLossRate: 0.1,
            dice: [2, 5],
            intelligence: { red: { level: "I0" }, blue: { level: "I0" } },
          },
        ]),
        { startHour: 0, endHour: 4 },
        new Map(),
        {},
        {},
      ),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_REFEREE_INPUT",
  );
});
