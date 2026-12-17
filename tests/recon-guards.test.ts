import test from "node:test";
import assert from "node:assert/strict";
import { freezeOpeningCoefficients } from "../src/simulation/facilities.js";
import { openingCoefficient } from "../src/reconnaissance/resource-units.js";
import { baseState, freezeFor, referee } from "./recon-helpers.js";
import { ENGAGEMENT, addValidReport } from "./combat-helpers.js";
import { assessEngagementIntelligence } from "../src/intelligence/index.js";
import { runReconnaissance, projectReconReceipts } from "../src/reconnaissance/index.js";
import { executeScenarioRound, publishScenarioRecon } from "../src/campaign/service.js";
import { initializeStore, loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { makeTempDir } from "./helpers.js";
import { scenario, buildRound, reconReferee } from "./recon-service-helpers.js";

const seat = "red:fulda";
const unitIds = ["red-1st-armor"];
const area = { kind: "point" as const, point: { lon: 9.93, lat: 50.58 } };
const task = {
  id: "probe",
  seat,
  area,
  method: "ground-recon",
  force: { unitIds },
  constraints: { startHour: 0, endHour: 1 },
} as const;

test("侦察发布后省略侦察输入仍从该节点继续", () => {
  const s = scenario();
  const saveDir = makeTempDir("bound-recon");
  initializeStore(saveDir, s.openingState);
  const round = buildRound(s.rounds[0]!, s.openingState, [], reconReferee(0, []));
  const { reconPublication } = publishScenarioRecon({ saveDir, round });
  delete round.recon;
  const outcome = executeScenarioRound({ saveDir, round });
  assert.equal(outcome.result.reconDigest, reconPublication.signature.digest);
  assert.equal(loadPublishedCampaign(saveDir).state.hour, 4);
});

test("实际执行不可超时、无兵力、超距或在执行间隙观察", () => {
  const s = baseState();
  const frozen = freezeFor(s, [task]);
  for (const execution of [
    { unitIds: [], startHour: 0, endHour: 1 },
    { unitIds, startHour: 2, endHour: 3 },
  ]) {
    assert.throws(() =>
      runReconnaissance(
        s,
        frozen,
        referee([{ requestId: task.id, status: "completed", executions: [execution], coverage: [area] }]),
      ),
    );
  }
  const far = { ...area, point: { lon: 14, lat: 54 } };
  assert.throws(
    () =>
      runReconnaissance(
        s,
        freezeFor(s, [{ ...task, area: far }]),
        referee([{ requestId: task.id, status: "completed", coverage: [far] }]),
      ),
    { code: "INVALID_COVERAGE" },
  );
  assert.throws(
    () =>
      runReconnaissance(
        s,
        frozen,
        referee([
          {
            requestId: task.id,
            status: "completed",
            coverage: [area],
            executions: [
              { unitIds, startHour: 0, endHour: 0.2 },
              { unitIds, startHour: 0.8, endHour: 1 },
            ],
            observations: [{ observationId: "gap", outcome: "missed", observedAtHour: 0.5 }],
          },
        ]),
      ),
    { code: "INVALID_OBSERVATION" },
  );
});

test("同一走廊的远距接敌只产生裁判候选", () => {
  const s = scenario();
  const saveDir = makeTempDir("corridor-intel");
  initializeStore(saveDir, s.openingState);
  const round = buildRound(s.rounds[0]!, s.openingState, [], reconReferee(0, []));
  round.referee.ground.closingCorridors = { "red-1st-armor": "A", "blue-northag-bde": "A" };
  const { result } = executeScenarioRound({ saveDir, round });
  const candidates = result.phases[1].outcome.contactCandidates!;
  assert.ok(
    candidates.some(
      (c) => c.red === "red-1st-armor" && c.blue === "blue-northag-bde" && c.sameCorridor && c.distanceKm > 30,
    ),
  );
  assert.equal(result.candidateState.intelligence?.reports.length ?? 0, 0);
});

test("航空侦察与 3A 共用主用机场组，保留全毁地板和无组分支", () => {
  const state = baseState();
  const base = state.airbases["blue-fulda-ab"]!;
  const other = state.airbases["blue-northag-ab"]!;
  base.mainBases = [
    { baseId: base.id, weight: 1 },
    { baseId: other.id, weight: 2 },
  ];
  base.status = "damaged";
  other.status = "normal";
  assert.equal(openingCoefficient(state, base.id), 0.7);
  assert.equal(freezeOpeningCoefficients(state.airbases)[base.id], 0.7);
  other.status = "destroyed";
  assert.equal(openingCoefficient(state, base.id), 0.1);
  base.mainBases = [];
  assert.equal(openingCoefficient(state, base.id), 1);
});

test("能到达近端不足以声称全区覆盖，定点观察缺参数需依据", () => {
  const s = baseState();
  const large = { kind: "circle" as const, center: area.point, radiusKm: 80 };
  const frozen = freezeFor(s, [{ ...task, area: large }]);
  assert.throws(
    () => runReconnaissance(s, frozen, referee([{ requestId: task.id, status: "completed", coverage: [large] }])),
    { code: "INVALID_COVERAGE" },
  );
  const fixed = freezeFor(s, [{ ...task, method: "point-observation" }]);
  const item = { requestId: task.id, status: "completed" as const, coverage: [area] };
  assert.throws(() => runReconnaissance(s, fixed, referee([item])), { code: "INVALID_COVERAGE" });
  assert.equal(
    runReconnaissance(s, fixed, referee([{ ...item, basis: "观察点在请求区内" }])).tasks[0]?.status,
    "completed",
  );
});

test("不能把交战判定时间改到未来获取优势", () => {
  const { state } = addValidReport(baseState(), "red", "late", { observedAtHour: 3, availableAtHour: 3 });
  assert.throws(
    () =>
      assessEngagementIntelligence(state, {
        ...ENGAGEMENT,
        intelligence: { red: { level: "I4", assessedAtHour: 3, reportIds: ["late@v1"] } },
      }),
    { code: "INVALID_INTEL_ASSESSMENT" },
  );
});

test("同方其他指挥部收到的报告不能直接用于交战", () => {
  const { state } = addValidReport(baseState(), "red", "local");
  state.intelligence!.reports[0]!.recipients[0]!.seat = "red:northag";
  assert.throws(
    () =>
      assessEngagementIntelligence(state, {
        ...ENGAGEMENT,
        intelligence: { red: { level: "I3", reportIds: ["local@v1"] } },
      }),
    { code: "INTEL_REPORT_UNAVAILABLE" },
  );
});

test("席位回执在送达前不得透露识别结果或编号", () => {
  const state = baseState();
  const result = runReconnaissance(
    state,
    freezeFor(state, [task]),
    referee([
      {
        requestId: task.id,
        status: "completed",
        coverage: [area],
        observations: [
          {
            observationId: "later",
            outcome: "identified",
            observedAtHour: 0.5,
            availableAtHour: 3,
            recipients: [{ seat, availableAtHour: 3 }],
            intelUnitId: "future",
            reportId: "late",
            description: "测试",
            targetUnitIds: ["blue-11acr"],
          },
        ],
      },
    ]),
  );
  assert.deepEqual(projectReconReceipts(result, seat)[0]?.observations, []);
  assert.equal(projectReconReceipts(result, seat, 3)[0]?.observations[0]?.intelUnitId, "future");
});
