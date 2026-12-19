import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initializeStore, loadPublishedCampaign, loadPublishedChain } from "../src/storage/campaign-store.js";
import { commitTrial } from "../src/storage/commit.js";
import { digestOf } from "../src/storage/digest.js";
import { signTrial } from "../src/simulation/signing.js";
import { loadScenario } from "../src/scenario/index.js";
import {
  buildMobilizationState,
  holdOrders,
  mobilizationReferee,
  runMobilizationTrial,
} from "./mobilization-helpers.js";
import { makeTempDir } from "./helpers.js";
import type { MobilizationPlan } from "../src/mobilization/types.js";
import type { CampaignState } from "../src/model/campaign.js";
import type { RefereeInput } from "../src/simulation/types.js";

function bluePlan(): MobilizationPlan {
  return {
    planId: "NATO-5PD-sample",
    planVersion: "fulda-mob-v1",
    motherId: "blue-div",
    nodeId: "blue-div",
    side: "blue",
    approval: "approved",
    configStatus: "pending",
    orderedHour: 0,
    arrived: { personnel: 300, equipment: { tank: 30 } },
    target: { personnel: 600, equipment: { tank: 60 } },
    normalHours: 8,
    source: {
      kind: "legacy",
      title: "NATO-5PD 样本剧本参数",
      date: "2026-12-17",
      credibility: "scenario-estimate",
    },
  };
}

function redPlan(): MobilizationPlan {
  return {
    planId: "WP-19MSD-sample",
    planVersion: "fulda-mob-v1",
    motherId: "red-div",
    nodeId: "red-div",
    side: "red",
    approval: "approved",
    configStatus: "pending",
    orderedHour: 0,
    arrived: { personnel: 300, equipment: { tank: 30 } },
    target: { personnel: 1200, equipment: { tank: 120 } },
    normalHours: 120,
    source: {
      kind: "legacy",
      title: "WP-19MSD 样本剧本参数",
      date: "2026-12-17",
      credibility: "scenario-estimate",
    },
  };
}

function sampleState(): CampaignState {
  return buildMobilizationState({
    campaignId: "mobilization-two-round",
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "blue-div", parent_id: "theater", personnel: 0, side: "blue" },
      { id: "blue-bde1", parent_id: "blue-div", personnel: 100, equipment: { tank: 10 }, side: "blue" },
      { id: "blue-bde2", parent_id: "blue-div", personnel: 100, equipment: { tank: 10 }, side: "blue" },
      { id: "blue-art", parent_id: "blue-div", personnel: 100, equipment: { tank: 10 }, side: "blue" },
      { id: "red-div", parent_id: "theater", personnel: 0, side: "red" },
      { id: "red-bde1", parent_id: "red-div", personnel: 100, equipment: { tank: 10 }, side: "red" },
      { id: "red-bde2", parent_id: "red-div", personnel: 100, equipment: { tank: 10 }, side: "red" },
      { id: "red-art", parent_id: "red-div", personnel: 100, equipment: { tank: 10 }, side: "red" },
      { id: "red-sparring", parent_id: "theater", personnel: 100, side: "red" },
    ],
    deployments: [
      { id: "dep-blue-bde1", formationNodeId: "blue-bde1" },
      { id: "dep-blue-bde2", formationNodeId: "blue-bde2" },
      { id: "dep-blue-art", formationNodeId: "blue-art" },
      { id: "dep-red-bde1", formationNodeId: "red-bde1", side: "red" },
      { id: "dep-red-bde2", formationNodeId: "red-bde2", side: "red" },
      { id: "dep-red-art", formationNodeId: "red-art", side: "red" },
      { id: "dep-red-sparring", formationNodeId: "red-sparring", side: "red" },
    ],
    plans: [bluePlan(), redPlan()],
  });
}

function round0Referee(state: CampaignState): RefereeInput {
  return mobilizationReferee(state, {
    events: [{ eventId: "red-harass-0", startHour: 0, endHour: 4 }],
    rulings: [
      {
        rulingId: "r-red-0",
        nodeIds: ["red-bde2"],
        eventIds: ["red-harass-0"],
        severity: "general",
        basis: "ROUND_SECRET_BASIS_0",
      },
    ],
    engagements: [
      {
        id: "E-blue-stop",
        theater: "fulda",
        attackerUnit: "dep-blue-bde1",
        defenderUnit: "dep-red-sparring",
        startHour: 2,
        endHour: 2.5,
        noLoss: true,
      },
    ],
  });
}

function round1Referee(state: CampaignState): RefereeInput {
  return mobilizationReferee(state, {
    events: [
      { eventId: "red-art-stop-event", startHour: 5.5, endHour: 6 },
    ],
    rulings: [
      {
        rulingId: "r-red-art-stop",
        nodeIds: ["red-art"],
        eventIds: ["red-art-stop-event"],
        directCombatHour: 6,
        basis: "ROUND_SECRET_BASIS_1",
      },
    ],
  });
}

function commitRound(
  saveDir: string,
  state: CampaignState,
  referee: RefereeInput,
  trialId: string,
  signerId = "gm-mob",
) {
  const frozenOrders = holdOrders(state);
  const { result } = runMobilizationTrial(state, referee, { trialId });
  const signature = signTrial(result, { id: signerId, role: "gm" });
  const commit = commitTrial({
    saveDir,
    result,
    signature,
    frozenOrders,
    refereeInput: referee,
  });
  return { result, signature, commit };
}

test("6.1 两轮整例：连续运行与 H+4 新进程读档续推的 H+8 一致", () => {
  const opening = sampleState();
  assert.equal(opening.mobilization?.planVersion, "fulda-mob-v1");
  const continuousDir = makeTempDir("mob-two-continuous");
  initializeStore(continuousDir, structuredClone(opening));
  commitRound(continuousDir, opening, round0Referee(opening), "continuous-r0");
  const state4 = loadPublishedCampaign(continuousDir, { log: false }).state;
  assert.equal(state4.units["dep-blue-bde1"]!.personnel, 125);
  assert.equal(state4.mobilization!.nodes["blue-bde1"]!.status, "terminated");
  assert.equal(state4.mobilization!.nodes["red-bde2"]!.lastReduction, 0.33);
  const first = commitRound(continuousDir, state4, round1Referee(state4), "continuous-r1");
  const state8 = loadPublishedCampaign(continuousDir, { log: false }).state;
  assert.equal(state8.units["dep-blue-bde1"]!.personnel, 125);
  assert.equal(state8.units["dep-blue-bde2"]!.personnel, 200);
  assert.equal(state8.units["dep-blue-art"]!.personnel, 200);
  assert.equal(state8.units["dep-red-art"]!.personnel, 115);
  assert.equal(state8.mobilization!.nodes["red-art"]!.status, "terminated");
  assert.equal(state8.mobilization!.nodes["red-bde2"]!.status, "active");
  assert.equal(state8.units["dep-red-bde2"]!.personnel, 116);
  assert.equal(state8.mobilization!.planVersion, "fulda-mob-v1");
  const history = loadPublishedChain(continuousDir);
  assert.equal(history.rounds.length, 2);
  assert.equal(history.rounds[1]!.history.r1?.mobilization?.planVersion, "fulda-mob-v1");
  assert.equal(
    history.rounds[1]!.history.r1?.mobilization?.nodes.find((n) => n.nodeId === "red-art")?.status,
    "terminated",
  );

  // H+4 快照由独立进程仅凭存档与第二轮输入续推。
  const restartBase = makeTempDir("mob-two-restart-base");
  initializeStore(restartBase, structuredClone(opening));
  commitRound(restartBase, opening, round0Referee(opening), "restart-r0");
  const restartReferee = round1Referee(loadPublishedCampaign(restartBase, { log: false }).state);
  const script = `
    import { readFileSync } from 'node:fs';
    import { loadPublishedCampaign } from './dist/src/storage/campaign-store.js';
    import { freezeOrders } from './dist/src/orders/index.js';
    import { activeSeats } from './dist/src/model/types.js';
    import { runTrial } from './dist/src/simulation/trial.js';
    import { signTrial } from './dist/src/simulation/signing.js';
    import { commitTrial } from './dist/src/storage/commit.js';
    import { digestOf } from './dist/src/storage/digest.js';
    import { loadPublishedChain } from './dist/src/storage/campaign-store.js';
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const state = loadPublishedCampaign(input.saveDir, { log: false }).state;
    const candidates = activeSeats(state.formations).map((seat) => ({
      id: 'hold-' + seat, campaignId: state.campaignId, turn: state.hour, seat,
      kind: 'hold', units: [],
      preparedBy: { id: 'dm-' + seat, role: 'dm', seat },
    }));
    const confirmations = candidates.map((candidate) => ({
      candidateId: candidate.id,
      confirmedBy: { id: 'dm-' + candidate.seat, role: 'dm', seat: candidate.seat },
      decision: 'confirm',
    }));
    const frozenOrders = freezeOrders({
      campaignId: state.campaignId, turn: state.hour, candidates, confirmations,
      tree: state.formations, assignments: state.commandAssignments,
    });
    const result = runTrial(state, frozenOrders, input.referee, { trialId: 'resume-r1' });
    const signature = signTrial(result, { id: 'gm-resume', role: 'gm' });
    const commit = commitTrial({
      saveDir: input.saveDir, result, signature, frozenOrders, refereeInput: input.referee,
    });
    const next = loadPublishedCampaign(input.saveDir, { log: false }).state;
    process.stdout.write(JSON.stringify({
      digest: commit.receipt.digest,
      stateDigest: digestOf(next),
      projectionDigest: digestOf(result.r1.seatProjections),
      historyDigest: digestOf(loadPublishedChain(input.saveDir).rounds.map((item) => item.history.digest)),
    }));
  `;
  const compiledScript = script.replaceAll('./dist/src/', new URL('../src/', import.meta.url).href);
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", compiledScript], {
    input: JSON.stringify({ saveDir: restartBase, referee: restartReferee }),
    encoding: "utf8",
    timeout: 20000,
  });
  const resumed = JSON.parse(output) as Record<string, string>;
  assert.equal(resumed.stateDigest, digestOf(state8));
  assert.equal(resumed.projectionDigest, digestOf(first.result.r1!.seatProjections));
  const restartState = loadPublishedCampaign(restartBase, { log: false }).state;
  assert.equal(digestOf(restartState.mobilization!.nodes), digestOf(state8.mobilization!.nodes));
  const restartChain = loadPublishedChain(restartBase);
  assert.deepEqual(
    restartChain.rounds.map((item) => item.history.digest),
    history.rounds.map((item) => item.history.digest),
  );
  assert.equal(restartChain.rounds[1]!.history.r1?.mobilization?.totals.progressed, first.result.r1?.mobilization?.totals.progressed);
});

test("6.2 双方已核定样本试算、签署、恢复并逐项对照核查表", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const plans = scenario.openingState.mobilization?.plans ?? [];
  assert.equal(plans.some((plan) => plan.approval === "approved"), true);
  const nato = plans.find((plan) => plan.motherId === "NATO-5PD")!;
  assert.equal(nato.approval, "approved");
  assert.equal(nato.normalHours, 96);
  assert.equal(nato.arrived?.personnel, 12780);
  assert.equal(nato.target?.personnel, 21300);
  const wp19 = plans.find((plan) => plan.motherId === "WP-19MSD")!;
  assert.equal(wp19.approval, "excluded");
  assert.equal(wp19.target, undefined);
  assert.equal(scenario.openingState.mobilization?.planVersion, "mob1980-v1");
  const approvedNodes = Object.values(scenario.openingState.mobilization!.nodes);
  assert.equal(approvedNodes.length > 0, true);
  assert.equal(approvedNodes.every((node) => node.planVersion === "mob1980-v1"), true);
  const sumInitialPersonnel = approvedNodes.reduce((sum, node) => sum + node.initial.personnel, 0);
  const sumTargetPersonnel = approvedNodes.reduce((sum, node) => sum + node.target.personnel, 0);
  assert.equal(sumInitialPersonnel, 119596);
  assert.equal(sumTargetPersonnel, 202418);

  // 双方样本在合成整例中完成试算、签署、提交与恢复；历史与核查表版本一致。
  const opening = sampleState();
  const saveDir = makeTempDir("mob-acceptance");
  initializeStore(saveDir, structuredClone(opening));
  commitRound(saveDir, opening, round0Referee(opening), "accept-r0");
  const state4 = loadPublishedCampaign(saveDir, { log: false }).state;
  const second = commitRound(saveDir, state4, round1Referee(state4), "accept-r1");
  assert.equal(second.commit.status, "committed");
  const loaded = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(loaded.hour, 8);
  const chain = loadPublishedChain(saveDir);
  assert.equal(chain.rounds.every((item) => item.history.r1?.mobilization?.planVersion === "fulda-mob-v1"), true);
  const doc = readFileSync(resolve("docs/mobilization-research.md"), "utf8");
  assert.match(doc, /mobilization-0\.1\.0/);
  assert.match(doc, /NATO-5PD/);
  assert.match(doc, /WP-19MSD/);
  const blueReport = second.result.r1!.reports.find((report) => report.side === "blue")!;
  const redReport = second.result.r1!.reports.find((report) => report.side === "red")!;
  assert.equal(blueReport.facts.some((fact) => fact.kind === "own-mobilization"), true);
  assert.equal(redReport.facts.some((fact) => fact.kind === "own-mobilization"), true);
  assert.equal(JSON.stringify(blueReport).includes("ROUND_SECRET_BASIS"), false);
  assert.equal(JSON.stringify(second.result.r1!.news).includes("ROUND_SECRET_BASIS"), false);
});
