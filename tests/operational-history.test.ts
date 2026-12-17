import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { executeScenarioRound } from "../src/campaign/service.js";
import { commitTrial } from "../src/storage/commit.js";
import { TrialError } from "../src/simulation/errors.js";
import {
  initializeStore,
  loadPublishedCampaign,
  loadPublishedChain,
} from "../src/storage/campaign-store.js";
import { buildTimeline } from "../src/review/timeline.js";
import { getDeploymentStrength, getPermanentFormationStrength } from "../src/deployment/index.js";
import { getDirectStrength } from "../src/deployment/index.js";
import { digestOf } from "../src/storage/digest.js";
import { buildSampleState, buildSyntheticUsArmoredDivision } from "../src/orbat/sample-division.js";
import { loadSampleResources } from "../src/orbat/sample-builder.js";
import type { FormationDocument } from "../src/formations/index.js";
import type { ScenarioRound, ScenarioOrderSubmission } from "../src/scenario/index.js";
import type { RefereeInput } from "../src/simulation/types.js";
import { hashFiles, listFilesRecursive, makeTempDir } from "./helpers.js";

const campaignId = "us-3ad-synthetic-1980";

function orders(turn: number): ScenarioOrderSubmission[] {
  const seats = [
    "red:fulda",
    "red:northag",
    "red:hq",
    "blue:fulda",
    "blue:northag",
    "blue:hq",
  ] as const;
  return seats.map((seat) => {
    const actor = { id: `dm-${seat}`, role: "dm" as const, seat };
    if (seat === "blue:fulda") {
      return {
        id: `r${turn}-blue-fulda`,
        campaignId,
        seat,
        kind: "command" as const,
        units: ["us-3ad", "us-3ad-2bde"],
        preparedBy: { id: `ga-${seat}`, role: "ga" as const, seat },
        confirmedBy: actor,
      };
    }
    return {
      id: `r${turn}-${seat.replace(":", "-")}`,
      campaignId,
      seat,
      kind: "hold" as const,
      units: [],
      preparedBy: actor,
      confirmedBy: actor,
    };
  });
}

function air(): RefereeInput["air"] {
  return {
    adjudication: {
      superiority: { fulda: "blue", northag: "contested" },
      availableSorties: { red: 10, blue: 10 },
    },
    shares: [],
  };
}

function round1(): ScenarioRound {
  return {
    turn: 0,
    orderSubmissions: orders(0),
    referee: {
      turn: 0,
      targetTurn: 4,
      synthetic: true,
      privateGuidance: "PRIVATE_GUIDANCE_SHOULD_NOT_LEAK",
      air: air(),
      ground: {
        movements: [
          {
            unitId: "blue-3ad-2bde",
            to: { lon: 9.72, lat: 50.57 },
            startHour: 0.5,
            endHour: 2,
          },
        ],
        engagements: [
          {
            id: "eng-r0-integration",
            theater: "fulda",
            attackerUnit: "blue-3ad-2bde",
            defenderUnit: "blue-3ad-main",
            shareIds: [],
            startHour: 2,
            endHour: 3,
            defenderLoss: { personnel: 10, equipment: { "m1-tank": 2 } },
          },
        ],
      },
      strikes: [],
    },
  };
}

function round2(turn = 4): ScenarioRound {
  return {
    turn,
    orderSubmissions: orders(turn),
    referee: {
      turn,
      targetTurn: turn + 4,
      synthetic: true,
      air: air(),
      ground: { movements: [], engagements: [] },
      strikes: [],
    },
  };
}

test("B4/存档 完整师级战役：聚合损失、重复提交、失败回滚、历史恢复与外置资源去重", () => {
  const assetsDir = resolve(process.cwd(), "assets");
  const resources = loadSampleResources(assetsDir);
  const document = buildSyntheticUsArmoredDivision({ assetsDir }).document;
  const initialState = buildSampleState({ document });
  const saveDir = makeTempDir("operational-history");
  initializeStore(saveDir, structuredClone(initialState), undefined, resources);

  const formationFilesAfterInit = listFilesRecursive(join(saveDir, "resources/formations"));
  assert.equal(formationFilesAfterInit.length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "resources/catalog")).length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "resources/templates")).length, 1);
  const openingSnapshot = JSON.parse(
    readFileSync(join(saveDir, "opening.json"), "utf8"),
  ) as { state: { formations: { $resource?: string; digest?: string } } };
  assert.equal(openingSnapshot.state.formations.$resource, "formation-document");
  assert.equal(formationFilesAfterInit[0]?.includes(openingSnapshot.state.formations.digest!), true);

  const fullBefore = getPermanentFormationStrength(initialState, "us-3ad");
  const mainBefore = getDeploymentStrength(initialState, "blue-3ad-main");
  const platoonBefore = getDirectStrength(initialState, "us-3ad-1bde-1bn-a-2");
  const outcome = executeScenarioRound({ saveDir, round: round1(), resources });
  assert.equal(outcome.commit.status, "committed");
  assert.equal(outcome.commit.clockAdvanced, true);
  const stateAfter1 = outcome.commit.state;
  assert.equal(stateAfter1.hour, 4);
  const mainAfter = getDeploymentStrength(stateAfter1, "blue-3ad-main");
  assert.equal(mainAfter.personnel.total, mainBefore.personnel.total - 10);
  assert.equal(mainAfter.unallocatedLoss.personnel, 10);
  assert.equal(stateAfter1.formations.nodes.find((node) => node.id === "us-3ad-1bde-1bn-a-2")?.direct.equipment?.["m1-tank"]?.value, 4);
  assert.deepEqual(
    getDirectStrength(stateAfter1, "us-3ad-1bde-1bn-a-2"),
    platoonBefore,
  );
  assert.equal(getPermanentFormationStrength(stateAfter1, "us-3ad").personnel.total, fullBefore.personnel.total);
  assert.equal(stateAfter1.units?.["blue-3ad-main"]?.personnel, mainAfter.personnel.total);
  assert.equal(stateAfter1.units?.["blue-3ad-main"]?.losses.personnel, 10);
  assert.deepEqual(
    stateAfter1.deployments?.entities.find((entity) => entity.id === "blue-3ad-2bde")?.location,
    { lon: 9.72, lat: 50.57 },
  );

  // 快照与历史仅保存编制资源引用，不重复内嵌整份编制、装备目录或模板。
  const stateFiles = listFilesRecursive(join(saveDir, "states"));
  const historyFiles = listFilesRecursive(join(saveDir, "history"));
  assert.equal(stateFiles.length, 1);
  assert.equal(historyFiles.length, 1);
  const rawSnapshotText = readFileSync(join(saveDir, "states", stateFiles[0]!), "utf8");
  const snapshot = JSON.parse(rawSnapshotText) as { state: Record<string, unknown> };
  const storedFormations = snapshot.state.formations as { $resource?: string; digest?: string };
  assert.equal(storedFormations.$resource, "formation-document");
  assert.equal(typeof storedFormations.digest, "string");
  assert.equal(rawSnapshotText.includes("M1 Abrams"), false);
  assert.equal(rawSnapshotText.includes("PRIVATE_"), false);
  assert.equal(rawSnapshotText.includes("frozenOrders"), false);
  assert.equal(rawSnapshotText.length < 30000, true);
  const rawHistory = JSON.parse(readFileSync(join(saveDir, "history", historyFiles[0]!), "utf8")) as {
    stateAfter: { formations: { $resource?: string } };
  };
  assert.equal(rawHistory.stateAfter.formations.$resource, "formation-document");
  assert.equal(listFilesRecursive(join(saveDir, "resources/formations")).length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "resources/catalog")).length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "resources/templates")).length, 1);

  // 读取正式链会校验资源摘要并还原完整编制，历史节点反映当时部署/损失。
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.openingState.formations.nodes.length, document.nodes.length);
  assert.equal(chain.rounds.length, 1);
  const h4State = chain.rounds[0]!.history.stateAfter;
  assert.equal(h4State.formations.nodes.length, document.nodes.length);
  assert.equal(h4State.hour, 4);
  assert.equal(h4State.lossLedger?.records.length, 1);
  assert.equal(h4State.lossLedger?.records[0]?.allocation, "aggregate");
  assert.equal(h4State.units?.["blue-3ad-main"]?.personnel, mainAfter.personnel.total);
  const timeline = buildTimeline(saveDir);
  assert.deepEqual(timeline.nodes.map((node) => node.hour), [0, 4]);
  assert.equal(timeline.currentHour, 4);
  const serializedTimeline = JSON.stringify(timeline);
  assert.equal(serializedTimeline.includes("PRIVATE_GUIDANCE"), false);
  assert.equal(serializedTimeline.includes("frozenOrders"), false);
  assert.equal(serializedTimeline.includes("privateGuidance"), false);
  const h4Unit = timeline.nodes[1]!.state.units.find((unit) => unit.id === "blue-3ad-main");
  assert.equal(h4Unit?.losses.personnel, 10);
  assert.equal(h4Unit?.location.lon, 9.52);

  // 同一签署结果重复提交不重复扣损。
  const duplicate = commitTrial({
    saveDir,
    result: outcome.result,
    signature: outcome.signature,
    frozenOrders: outcome.frozenOrders,
    refereeInput: structuredClone(round1().referee),
    resources,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.clockAdvanced, false);
  assert.equal(duplicate.pointer.hour, 4);
  assert.equal(duplicate.pointer.historyPaths.length, 1);
  assert.equal(loadPublishedChain(saveDir).rounds[0]!.history.stateAfter.units?.["blue-3ad-main"]?.losses.personnel, 10);

  // 失败试算不污染正式状态与存档文件。
  const beforeBad = hashFiles(saveDir);
  const badRound = round2();
  const badEngagement = {
    id: "eng-bad",
    theater: "fulda" as const,
    attackerUnit: "blue-3ad-2bde",
    defenderUnit: "blue-3ad-main",
    shareIds: [],
    startHour: 5,
    endHour: 6,
    defenderLoss: { personnel: 999999 },
  };
  badRound.referee.ground.engagements.push(badEngagement);
  assert.throws(
    () => executeScenarioRound({ saveDir, round: badRound, resources }),
    (error: unknown) => error instanceof TrialError && error.code === "INVALID_LOSS",
  );
  assert.deepEqual(hashFiles(saveDir), beforeBad);
  assert.equal(loadPublishedCampaign(saveDir, { log: false }).pointer.hour, 4);

  // 第二轮无编制变更：编制资源按摘要去重，仍只有一份编制/目录/模板文件。
  const outcome2 = executeScenarioRound({ saveDir, round: round2(), resources });
  assert.equal(outcome2.commit.status, "committed");
  assert.equal(outcome2.commit.pointer.hour, 8);
  assert.equal(outcome2.commit.pointer.historyPaths.length, 2);
  assert.equal(listFilesRecursive(join(saveDir, "resources/formations")).length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "resources/catalog")).length, 1);
  assert.equal(listFilesRecursive(join(saveDir, "resources/templates")).length, 1);
  const finalChain = loadPublishedChain(saveDir);
  assert.equal(finalChain.rounds.length, 2);
  assert.equal(finalChain.rounds[0]!.history.closingHour, 4);
  assert.equal(finalChain.rounds[1]!.history.closingHour, 8);
  assert.equal(finalChain.rounds[0]!.history.stateAfter.lossLedger?.records.length, 1);
  assert.equal(finalChain.rounds[1]!.history.stateAfter.lossLedger?.records.length, 1);
  assert.equal(finalChain.rounds[1]!.history.stateAfter.formations.nodes.length, document.nodes.length);
  const timeline2 = buildTimeline(saveDir);
  assert.deepEqual(timeline2.nodes.map((node) => node.hour), [0, 4, 8]);
  assert.equal(timeline2.currentHour, 8);
  assert.equal(timeline2.nodes[1]!.state.units.find((unit) => unit.id === "blue-3ad-main")?.losses.personnel, 10);
  assert.equal(timeline2.nodes[2]!.state.units.find((unit) => unit.id === "blue-3ad-main")?.losses.personnel, 10);
});

test("B4 旧编制状态仍可读取并保持旧字段兼容（无 deployments/lossLedger）", () => {
  const scenario = JSON.parse(
    readFileSync(resolve(process.cwd(), "assets/scenario/state-h0.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.equal("deployments" in scenario, false);
  assert.equal("lossLedger" in scenario, false);
  const formations = JSON.parse(
    readFileSync(resolve(process.cwd(), "assets/scenario/formations.json"), "utf8"),
  ) as FormationDocument;
  assert.equal(formations.schemaVersion, undefined);
  assert.equal(formations.nodes.every((node) => node.side === undefined), true);
});
