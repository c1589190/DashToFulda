import { FIXTURE_SEATS } from "./fixture-scenario.js";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadFixture, type ScenarioOrderSubmission, type ScenarioRound } from "./fixture-scenario.js";
import { executeScenarioRound, publishScenarioRecon } from "../src/campaign/service.js";
import { initializeStore, loadPublishedCampaign, loadPublishedChain, readCurrentPointer } from "../src/storage/campaign-store.js";
import { loadPublishedRecon } from "../src/storage/recon-store.js";
import { computeResultDigest, verifySignature } from "../src/simulation/signing.js";
import { Logger } from "../src/logging/index.js";
import { digestOf } from "../src/storage/digest.js";
import { makeTempDir, MemorySink } from "./helpers.js";
import { allSubmissions, activeSubmission, buildRound, reconReferee } from "./recon-service-helpers.js";
import type { RefereeInput } from "../src/simulation/types.js";
import type { R1Rules } from "../src/simulation/r1-types.js";

const R1_RULES: R1Rules = {
  version: "R1",
  roundMinutes: 240,
  air: {
    baseRate: { red: 0.5, blue: 0.5 },
    weatherBadMultiplier: 0.8,
    idleSupportFactor: 0.7,
    closeSupportStepSorties: 10,
    closeSupportStepBonus: 0.1,
    closeSupportCap: 0.3,
    repairLightHours: 4,
    repairHeavyHours: 8,
    mainBaseFloor: 0.1,
  },
  initialSuperiority: { fulda: "contested", northag: "contested" },
  initialSupportCoefficients: {
    red: { fulda: 1, northag: 1 },
    blue: { fulda: 1, northag: 1 },
  },
  ground: { contactKm: 30 },
};

const RECON_RULES = {
  deadlineMinutes: 15,
  decisionEffectiveMinutes: 15,
  allowedMethods: ["point-observation", "ground-recon", "air-recon", "electronic-recon", "battle-damage", "encounter"] as const,
  bounds: { minLon: 5, maxLon: 15, minLat: 47, maxLat: 55 },
  defaultSpeedKmPerHour: 40,
  airSpeedKmPerHour: 600,
  returnRequiredByDefault: true,
  coverageSampleResolution: 14,
};

function fixtureState() {
  const scenario = loadFixture();
  const state = structuredClone(scenario.openingState);
  for (const [id, name] of [
    ["red-1st-armor", "U1"],
    ["blue-11acr", "V1"],
  ] as const) {
    const unit = state.units[id]!;
    unit.name = name;
    unit.personnel = 30;
    unit.equipment = { tank: 10 };
    unit.losses = { personnel: 0, equipment: {} };
    unit.baseCombatPower = 100;
    unit.initialCombatPower = 100;
    unit.morale = "high";
    unit.equipmentWeights = { tank: 3 };
    const node = state.formations.nodes.find((item) => item.id === id)!;
    node.name = name;
    node.direct = {
      personnel: { status: "known", value: 30 },
      equipment: { tank: { status: "known", value: 10 } },
    };
  }
  state.units["red-1st-armor"]!.location = { lon: 9.9, lat: 50.6 };
  state.units["blue-11acr"]!.location = { lon: 9.9, lat: 50.6 };
  state.airbases["blue-fulda-ab"]!.mainBases = [{ baseId: "blue-fulda-ab", weight: 1 }];
  state.airbases["red-werra-ab"]!.mainBases = [{ baseId: "red-werra-ab", weight: 1 }];
  state.airbases["blue-fulda-ab"]!.status = "normal";
  state.airbases["blue-fulda-ab"]!.repairHoursRemaining = 0;
  state.airbases["red-werra-ab"]!.status = "normal";
  state.airbases["red-werra-ab"]!.repairHoursRemaining = 0;
  return { scenario, state };
}

function ordersForRound0(scenario: ReturnType<typeof loadFixture>): ScenarioOrderSubmission[] {
  return scenario.rounds[0]!.orderSubmissions.map((submission) => {
    const copy = structuredClone(submission) as ScenarioOrderSubmission & Record<string, unknown>;
    copy.decisionHour = submission.seat === "blue:fulda" ? 0.25 : 0.3;
    copy.confirmationHour = 0.3;
    copy.earliestEffectiveHour = 0.5;
    if (submission.seat === "blue:fulda") {
      copy.citedReports = [{ reportId: "O1", version: 1 }];
      copy.text = "PRIVATE_R1_SECRET_BLUE_ORDER";
    }
    return copy;
  });
}

function ordersForRound1(scenario: ReturnType<typeof loadFixture>): ScenarioOrderSubmission[] {
  return scenario.rounds[1]!.orderSubmissions.map((submission) => {
    const copy = structuredClone(submission) as ScenarioOrderSubmission & Record<string, unknown>;
    copy.decisionHour = 4.25;
    copy.confirmationHour = 4.3;
    copy.earliestEffectiveHour = 4.5;
    return copy;
  });
}

function round0(scenario: ReturnType<typeof loadFixture>, state: ReturnType<typeof fixtureState>["state"]): ScenarioRound {
  const active = activeSubmission("blue:hq", "recon-b", {
    area: { kind: "point", point: { lon: 9.9, lat: 50.6 } },
    method: "air-recon",
    force: {
      air: [{ shareId: "recon-b", baseId: "blue-fulda-ab", sorties: 2 }],
    },
    constraints: { startHour: 0, endHour: 0.25 },
    feedbackScope: ["blue:fulda", "blue:hq"],
  });
  const recon = reconReferee(
    0,
    [
      {
        requestId: "recon-b",
        status: "completed",
        coverage: [{ kind: "point", point: { lon: 9.9, lat: 50.6 } }],
        executions: [
          {
            air: [{ shareId: "recon-b", baseId: "blue-fulda-ab", sorties: 2 }],
            startHour: 0,
            endHour: 0.25,
          },
        ],
        observations: [
          {
            observationId: "obs-o1",
            outcome: "identified",
            observedAtHour: 0.1,
            intelUnitId: "intel-v1",
            reportId: "O1",
            description: "富尔达方向发现红方 U1",
            estimatedPosition: { lon: 9.9, lat: 50.6, errorRadiusKm: 1 },
            recipients: [
              { seat: "blue:fulda", availableAtHour: 0.25 },
              { seat: "blue:hq", availableAtHour: 0.5 },
            ],
            validUntilHour: 4,
            targetUnitIds: ["red-1st-armor"],
          },
        ],
      },
    ],
    {
      deadlineHour: 0.25,
      decisionEffectiveHour: 0.25,
      rules: RECON_RULES as never,
    },
  );
  const round = buildRound(scenario.rounds[0]!, state, [active], recon);
  round.recon!.orderSubmissions = allSubmissions([active]);
  round.recon!.rules = RECON_RULES as never;
  round.orderSubmissions = ordersForRound0(scenario);
  round.rulesVersion = "R1";
  round.rulesDigest = digestOf(R1_RULES);
  round.rules = R1_RULES;
  const referee = {
    turn: 0,
    targetTurn: 4,
    synthetic: true,
    rulesVersion: "R1",
    rulesDigest: digestOf(R1_RULES),
    rules: R1_RULES,
    air: {
      cards: [
        { cardId: "red-card", side: "red", baseId: "red-werra-ab", maxSorties: 40, strengthPercent: 100, baseRate: 0.5, weatherMultiplier: 1 },
        { cardId: "blue-card", side: "blue", baseId: "blue-fulda-ab", maxSorties: 40, strengthPercent: 100, baseRate: 0.5, weatherMultiplier: 1 },
      ],
      capCommitments: [
        { cardId: "red-card", theater: "fulda", sorties: 6 },
        { cardId: "blue-card", theater: "fulda", sorties: 6 },
      ],
      shares: [
        { shareId: "S1", side: "blue", theater: "fulda", mission: "close-support", sorties: 5, baseId: "blue-fulda-ab", cardId: "blue-card" },
        { shareId: "S2", side: "blue", theater: "fulda", mission: "independent-strike", sorties: 4, baseId: "blue-fulda-ab", cardId: "blue-card" },
      ],
      superiorityDice: { fulda: [3, 4], northag: [3, 4] },
    },
    ground: {
      movements: [],
      engagements: [
        {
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
              intelUnitId: "intel-v1",
              observedAtHour: 2,
              availableAtHour: 2,
              description: "E1 战后更新",
              estimatedPosition: { lon: 9.9, lat: 50.6, errorRadiusKm: 1 },
              recipients: [
                { seat: "blue:fulda", availableAtHour: 2 },
                { seat: "blue:hq", availableAtHour: 3 },
              ],
              targetUnitIds: ["red-1st-armor"],
              source: { type: "battle" },
            },
          ],
        },
      ],
    },
    strikes: [
      {
        id: "C1",
        theater: "fulda",
        side: "blue",
        shareIds: ["S2"],
        targetAirbaseId: "red-werra-ab",
        startHour: 2.5,
        endHour: 3,
        status: "completed",
        outcome: "hit",
        damage: { status: "damaged", severity: "light" },
      },
    ],
    r1: {
      rulings: [],
      events: [],
      moraleChanges: { "red-1st-armor": 0, "blue-11acr": 0 },
    },
  } as RefereeInput;
  round.referee = referee;
  return round;
}

function round1(scenario: ReturnType<typeof loadFixture>, state: ReturnType<typeof fixtureState>["state"]): ScenarioRound {
  const recon = reconReferee(4, [], {
    deadlineHour: 4.25,
    decisionEffectiveHour: 4.25,
    rules: RECON_RULES as never,
  });
  const round = buildRound(scenario.rounds[1]!, state, [], recon);
  round.recon!.orderSubmissions = allSubmissions([]);
  round.recon!.rules = RECON_RULES as never;
  round.orderSubmissions = ordersForRound1(scenario);
  round.rulesVersion = "R1";
  round.rulesDigest = digestOf(R1_RULES);
  round.rules = R1_RULES;
  round.referee = {
    turn: 4,
    targetTurn: 8,
    synthetic: true,
    rulesVersion: "R1",
    rulesDigest: digestOf(R1_RULES),
    rules: R1_RULES,
    air: { shares: [] },
    ground: { movements: [], engagements: [] },
    strikes: [],
    r1: {
      rulings: [],
      events: [],
      moraleChanges: { "red-1st-armor": 0, "blue-11acr": 0 },
    },
  } as RefereeInput;
  return round;
}

test("整例一/二：前置侦察、3A/3B/3C、结算、签署复位与两轮连续/重启一致", () => {
  const { scenario, state } = fixtureState();
  const saveDir = makeTempDir("r1-two-round");
  initializeStore(saveDir, structuredClone(state));
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });

  // 先发布侦察节点，再用错误份额触发 3C 失败，验证正式状态不变、重试取回原收据。
  const roundA = round0(scenario, state);
  const published = publishScenarioRecon({ saveDir, round: roundA, gmSigner: { id: "gm-r1", role: "gm" } });
  const reconDigest = published.reconPublication.signature.digest;
  assert.equal(published.reconPublication.result.resourceSummary.effectiveAirSortiesBySide.blue, 2);

  const broken = structuredClone(roundA);
  broken.referee.strikes[0]!.shareIds = ["S1"];
  assert.throws(() => executeScenarioRound({ saveDir, round: broken, logger }));
  assert.equal(loadPublishedCampaign(saveDir, { log: false }).state.hour, 0);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 0);
  assert.equal(loadPublishedRecon(saveDir, 0)?.publication.signature.digest, reconDigest);

  const first = executeScenarioRound({ saveDir, round: roundA, logger, gmSigner: { id: "gm-r1", role: "gm" } });
  assert.equal(first.reconPublication?.signature.digest, reconDigest);
  assert.equal(first.result.closingHour, 4);
  const air = first.result.phases[0].outcome;
  assert.equal(air.openingCoefficients["red-werra-ab"], 1);
  assert.equal(air.openingCoefficients["blue-fulda-ab"], 1);
  assert.equal(air.openingAvailableSorties?.blue, 20);
  assert.equal(air.openingAvailableSorties?.red, 20);
  assert.equal(air.reconConsumedSorties?.blue, 2);
  assert.equal(air.availableSorties.blue, 18);
  assert.equal(air.availableSorties.red, 20);
  assert.equal(air.allocatedEffectiveSorties.blue, 15);
  assert.equal(air.allocatedEffectiveSorties.red, 6);
  assert.equal(air.balance.blue, 3);
  assert.equal(air.balance.red, 14);
  assert.equal(air.shares.find((s) => s.shareId === "S1")?.effectiveSorties, 5);
  assert.equal(air.shares.find((s) => s.shareId === "S2")?.effectiveSorties, 4);
  assert.equal(air.superiorityTiers?.red.fulda, "contested");
  assert.equal(air.superiorityTiers?.blue.fulda, "contested");
  assert.equal(air.supportCoefficients?.blue.fulda, 1);

  const ground = first.result.phases[1].outcome;
  const e1 = ground.engagements[0]!;
  assert.equal(e1.combatants?.[0]?.loss.personnel, 3);
  assert.equal(e1.combatants?.[0]?.loss.equipment.tank, 1);
  assert.equal(e1.combatants?.[1]?.loss.personnel, 3);
  assert.equal(e1.combatants?.[1]?.loss.equipment.tank, 1);
  assert.equal(e1.intelligence?.advantage.side, "blue");
  assert.equal(e1.intelligence?.advantage.rating, "clear");
  assert.equal(e1.support?.[0]?.bonus, 0);
  assert.deepEqual(ground.consumedShareIds, ["S1"]);
  const strike = first.result.phases[2].outcome;
  assert.deepEqual(strike.consumedShareIds, ["S2"]);
  assert.equal(strike.facilityDamages.length, 1);
  assert.equal(strike.facilityDamages[0]?.severity, "light");
  assert.equal(strike.facilityDamages[0]?.repairHours, 4);

  const state4 = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(state4.hour, 4);
  for (const id of ["red-1st-armor", "blue-11acr"]) {
    assert.equal(state4.units[id]?.personnel, 27);
    assert.equal(state4.units[id]?.equipment.tank, 9);
    assert.equal(state4.r1?.units?.[id]?.baseCombatPower, 90);
    assert.equal(state4.r1?.units?.[id]?.morale, "high");
  }
  assert.equal(state4.airbases["red-werra-ab"]?.status, "damaged");
  assert.equal(state4.airbases["red-werra-ab"]?.repairHoursRemaining, 4);
  assert.equal(state4.airbases["blue-fulda-ab"]?.status, "normal");
  assert.equal(state4.r1?.airSituation?.theaters.fulda.redTier, "contested");
  assert.deepEqual(
    first.result.r1?.reports.map(report => `${report.side}:${report.theater}`).sort(),
    FIXTURE_SEATS.filter(seat => !seat.endsWith(':hq')).sort(),
  );
  assert.equal(first.result.r1?.news.length >= 1, true);
  assert.deepEqual(Object.keys(first.result.r1?.seatProjections ?? {}).sort(), [...FIXTURE_SEATS].sort());
  const history = loadPublishedChain(saveDir);
  assert.equal(history.rounds.length, 1);
  assert.equal(history.rounds[0]!.history.reconDigest, reconDigest);
  assert.deepEqual(history.rounds[0]!.history.r1?.settlement?.reports, first.result.r1?.reports);
  assert.equal(history.rounds[0]!.history.r1?.dice.some((d) => d.dice[0] === 2 && d.dice[1] === 5), true);

  // 分方投影与日志不泄露私令/隐藏关联/私有备注。
  const projectionText = JSON.stringify(first.result.r1?.seatProjections);
  assert.equal(projectionText.includes("PRIVATE_R1_SECRET"), false);
  assert.equal(projectionText.includes("PRIVATE_ORDER"), false);
  assert.equal(projectionText.includes("PRIVATE_GUIDANCE"), false);
  const logText = JSON.stringify(sink.records);
  assert.equal(logText.includes("PRIVATE_R1_SECRET"), false);
  assert.equal(logText.includes("PRIVATE_ORDER"), false);
  assert.equal(logText.includes("PRIVATE_GUIDANCE"), false);
  const blueFuldaProjection = JSON.stringify(
    first.result.r1?.seatProjections?.["blue:fulda"] ?? {},
  );
  assert.equal(blueFuldaProjection.includes("red:hq"), false);
  assert.equal(blueFuldaProjection.includes("red:fulda"), false);
  assert.equal(blueFuldaProjection.includes("PRIVATE"), false);

  // 改写已签候选任意报告或原骰后旧签署失效。
  const signature = first.signature;
  verifySignature(first.result, signature);
  const tamperedReport = structuredClone(first.result);
  tamperedReport.r1!.reports[0]!.summary = "伪造战报";
  assert.notEqual(computeResultDigest(tamperedReport), signature.digest);
  assert.throws(() => verifySignature(tamperedReport, signature));
  const tamperedDice = structuredClone(first.result);
  tamperedDice.r1!.dice[0]!.dice[0] = 6;
  assert.notEqual(computeResultDigest(tamperedDice), signature.digest);

  // 连续执行第二轮与从 H+4 快照复制的重启路径对比。
  const restartDir = makeTempDir("r1-two-round-restart");
  cpSync(saveDir, restartDir, { recursive: true });
  const round2a = round1(scenario, state4);
  const roundInput = JSON.stringify({ saveDir: restartDir, round: round2a });
  const second = executeScenarioRound({ saveDir, round: round2a, logger, gmSigner: { id: "gm-r1", role: "gm" } });
  // 独立进程仅接收第二轮输入和存档路径，避免沿用内存中的原骰或工作稿。
  const resume = `
    import { readFileSync } from 'node:fs';
    import { executeScenarioRound } from './dist/src/campaign/service.js';
    import { digestOf } from './dist/src/storage/digest.js';
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const { result } = executeScenarioRound({ ...input, gmSigner: { id: 'gm-r1', role: 'gm' } });
    process.stdout.write(digestOf(result.r1.seatProjections));
  `;
  const projectionDigest = execFileSync(process.execPath, ['--input-type=module', '-e', resume], {
    input: roundInput, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(second.result.closingHour, 8);
  const air2 = second.result.phases[0].outcome;
  assert.equal(air2.openingCoefficients["red-werra-ab"], 0.1);
  assert.equal(air2.openingCoefficients["blue-fulda-ab"], 1);
  assert.equal(air2.shares.length, 0);
  assert.equal(air2.supportCoefficients?.blue.fulda, 0.7);
  assert.equal(air2.supportCoefficients?.red.fulda, 0.7);
  assert.deepEqual(
    second.result.r1?.settlement?.reports.map(report => `${report.side}:${report.theater}`).sort(),
    FIXTURE_SEATS.filter(seat => !seat.endsWith(':hq')).sort(),
  );
  const state8 = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(state8.hour, 8);
  assert.equal(state8.airbases["red-werra-ab"]?.status, "normal");
  assert.equal(state8.airbases["red-werra-ab"]?.repairHoursRemaining, 0);
  for (const id of ["red-1st-armor", "blue-11acr"]) {
    assert.equal(state8.units[id]?.personnel, 27);
    assert.equal(state8.units[id]?.equipment.tank, 9);
    assert.equal(state8.r1?.units?.[id]?.baseCombatPower, 90);
    assert.equal(state8.r1?.units?.[id]?.morale, "high");
  }
  const chain = loadPublishedChain(saveDir);
  const resumedChain = loadPublishedChain(restartDir);
  assert.equal(chain.rounds.length, 2);
  assert.equal(resumedChain.rounds.length, 2);
  assert.equal(digestOf(state8), digestOf(loadPublishedCampaign(restartDir, { log: false }).state));
  assert.deepEqual(
    chain.rounds.map((item) => item.history.digest),
    resumedChain.rounds.map((item) => item.history.digest),
  );
  assert.equal(digestOf(second.result.r1!.seatProjections), projectionDigest);
  assert.equal(second.result.r1?.settlement?.hour, 8);
  // 第二轮快照不复制首轮历史、原令或静态地图。
  const pointer = readCurrentPointer(saveDir);
  const snapshotText = readFileSync(join(saveDir, pointer.statePath), "utf8");
  assert.equal(snapshotText.includes("PRIVATE_R1_SECRET"), false);
  assert.equal(snapshotText.includes("frozenOrders"), false);
  assert.equal(snapshotText.includes("reconPublication"), false);
  assert.equal(snapshotText.includes("phases"), false);
  assert.equal(pointer.historyPaths.length, 2);
});
