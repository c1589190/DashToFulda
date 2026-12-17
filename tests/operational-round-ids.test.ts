import test from "node:test";
import assert from "node:assert/strict";
import { executeScenarioRound } from "../src/campaign/service.js";
import { commitTrial } from "../src/storage/commit.js";
import { initializeStore } from "../src/storage/campaign-store.js";
import { getDeploymentStrength } from "../src/deployment/index.js";
import type { ScenarioOrderSubmission, ScenarioRound } from "../src/scenario/index.js";
import type { RefereeInput } from "../src/simulation/types.js";
import { buildOpposingSampleState } from "./opposing-fixture.js";
import { makeTempDir } from "./helpers.js";

const campaignId = "us-3ad-synthetic-1980";

function orders(turn: number): ScenarioOrderSubmission[] {
  const seats = ["red:fulda", "red:northag", "red:hq", "blue:fulda", "blue:northag", "blue:hq"] as const;
  return seats.map((seat) => {
    const actor = { id: `dm-${seat}`, role: "dm" as const, seat };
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

function roundWithId(turn: number, engagementId: string): ScenarioRound {
  return {
    turn,
    orderSubmissions: orders(turn),
    referee: {
      turn,
      targetTurn: turn + 4,
      synthetic: true,
      air: air(),
      ground: {
        movements: [],
        engagements: [
          {
            id: engagementId,
            theater: "fulda",
            attackerUnit: "red-opfor",
            defenderUnit: "blue-3ad-main",
            shareIds: [],
            startHour: turn + 1,
            endHour: turn + 2,
            defenderLoss: { personnel: 2, equipment: { "m1-tank": 1 } },
          },
        ],
      },
      strikes: [],
    },
  };
}

test("I3 跨回合相同交战编号生成唯一损失事件 ID，重复提交同轮不重复扣损", () => {
  const { state, resources } = buildOpposingSampleState();
  const saveDir = makeTempDir("round-loss-ids");
  initializeStore(saveDir, structuredClone(state), undefined, resources);
  const mainBefore = getDeploymentStrength(state, "blue-3ad-main");

  const first = executeScenarioRound({ saveDir, round: roundWithId(0, "eng-repeat"), resources });
  assert.equal(first.commit.status, "committed");
  const state1 = first.commit.state;
  assert.equal(state1.lossLedger?.records.length, 1);
  const firstId = state1.lossLedger!.records[0]!.id;
  assert.equal(firstId, `${campaignId}:H0:eng-repeat:blue-3ad-main:defender`);
  assert.equal(getDeploymentStrength(state1, "blue-3ad-main").personnel.total, mainBefore.personnel.total - 2);

  const second = executeScenarioRound({ saveDir, round: roundWithId(4, "eng-repeat"), resources });
  assert.equal(second.commit.status, "committed");
  const state2 = second.commit.state;
  assert.equal(state2.hour, 8);
  assert.equal(state2.lossLedger?.records.length, 2);
  const ids = state2.lossLedger!.records.map((record) => record.id);
  assert.equal(new Set(ids).size, 2);
  assert.equal(ids.includes(`${campaignId}:H4:eng-repeat:blue-3ad-main:defender`), true);
  assert.equal(getDeploymentStrength(state2, "blue-3ad-main").personnel.total, mainBefore.personnel.total - 4);
  assert.equal(state2.units?.["blue-3ad-main"]?.losses.personnel, 4);
  assert.equal(state2.units?.["blue-3ad-main"]?.losses.equipment["m1-tank"], 2);

  const duplicate = commitTrial({
    saveDir,
    result: second.result,
    signature: second.signature,
    frozenOrders: second.frozenOrders,
    refereeInput: structuredClone(roundWithId(4, "eng-repeat").referee),
    resources,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.clockAdvanced, false);
  assert.equal(duplicate.state.lossLedger?.records.length, 2);
  assert.equal(getDeploymentStrength(duplicate.state, "blue-3ad-main").personnel.total, mainBefore.personnel.total - 4);
  assert.equal(duplicate.pointer.historyPaths.length, 2);
});
