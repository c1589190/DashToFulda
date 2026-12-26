import assert from "node:assert/strict";
import test from "node:test";
import { ensureDeploymentDocument, findDeploymentEntity } from "../src/deployment/deployments.js";
import type { CampaignState } from "../src/model/campaign.js";
import { setReadinessRoute } from "../src/readiness/access.js";
import { initializeReadiness, parseReadinessRules } from "../src/readiness/rules.js";
import { applyR2Aftermath, assertR2AftermathReview, type R2AftermathInput } from "../src/simulation/r2-aftermath.js";
import { lockR2ContestDice } from "../src/simulation/r2-draft-store.js";
import { buildR2ProbabilityTable } from "../src/simulation/r2-probability.js";
import { makeTempDir } from "./helpers.js";
import { buildTimelineRounds } from "./timeline-helpers.js";

const rules = parseReadinessRules({ schemaVersion: 1, basis: "合成行动回执" });
const digest = "a".repeat(64);
const a = "blue-11acr", b = "red-1st-armor";
const table = buildR2ProbabilityTable(345.344, 372, { baseDraw: 20, sensitivity: 2, decisiveShare: 0.25 });
function fixture(roll: number, blocked = false) {
  const state: CampaignState = { ...buildTimelineRounds().openingState, hour: 0,
    combatRules: { $resource: "combat-rules", version: "R2", digest, path: `resources/combat-rules/${digest}.json` } };
  state.deployments = ensureDeploymentDocument(state);
  for (const id of [a, b]) {
    const row = findDeploymentEntity(state.deployments, id)!;
    row.readiness = setReadinessRoute(initializeReadiness(rules, 120), { supply: "normal", throughput: 1,
      withdrawal: blocked && id === b ? "blocked" : "open", evaluatedSecond: 120, source: { kind: "graph", revision: "synthetic" } }).state;
  }
  const dice = lockR2ContestDice(makeTempDir("r2-aftermath"), { campaignId: state.campaignId, openingSecond: 0,
    openingDigest: "b".repeat(64), rulesDigest: digest, engagementId: "synthetic-contest" }, table, () => roll).record;
  const input: R2AftermathInput = { dice, contact: { fromSecond: 0, toSecond: 120 }, roundEndSecond: 300,
    a: { deploymentId: a, actionId: "advance-test", authorized: ["advance", "pursue"] },
    b: { deploymentId: b, actionId: "hold-test", authorized: ["counter"] } };
  return { state, input };
}

function addRoute(state: CampaignState, command: R2AftermathInput["a"], mode: NonNullable<R2AftermathInput["a"]["route"]>["mode"], toSecond = 240) {
  const from = findDeploymentEntity(state.deployments!, command.deploymentId)!.location;
  const to = { lon: from.lon + 0.001, lat: from.lat };
  command.route = { mode, proofRef: "synthetic-verified-route", path: { fromSecond: 120, toSecond, from, to } };
  return to;
}

test("五档组织度镜像，局部胜、僵持及防御反击各有独立行动资格", () => {
  for (const [roll, outcome, aRemaining, bRemaining, eligibleA, eligibleB] of [
    [1, "a-decisive", 75, 45, ["advance", "pursue"], ["withdraw"]],
    [36, "a-limited", 70, 60, ["advance"], ["withdraw"]],
    [56, "draw", 65, 65, [], []],
    [57, "b-limited", 60, 70, ["withdraw"], []],
    [100, "b-decisive", 45, 75, ["withdraw"], ["counter"]],
  ] as const) {
    const { state, input } = fixture(roll);
    const result = applyR2Aftermath(state, rules, input);
    assert.equal(result.outcome, outcome);
    assert.deepEqual(result.motion.a.eligible, eligibleA);
    assert.deepEqual(result.motion.b.eligible, eligibleB);
    assert.equal(result.motion.a.organization.after, aRemaining);
    assert.equal(result.motion.b.organization.after, bRemaining);
    assert.equal(findDeploymentEntity(state.deployments!, a)!.readiness!.organization, 80);
  }
});

test("回合最后一秒获胜也不加时；按位置结算独占目标，独立记录防方迟滞", () => {
  const { state, input } = fixture(36);
  const target = addRoute(state, input.a, "advance");
  input.roundEndSecond = 120;
  input.objectives = [{ id: "advance-target", point: target, claimants: ["a", "b"] }];
  input.delay = { actionId: input.b.actionId, secondsRequired: 120 };
  const result = applyR2Aftermath(state, rules, input);
  assert.equal(result.motion.a.ended, 120);
  assert.equal(result.motion.a.status, "pending");
  assert.equal(result.control[0]?.status, "unconfirmed");
  assert.deepEqual(result.delay, { actionId: input.b.actionId, elapsed: 120, complete: true });
  assertR2AftermathReview(state, rules, input, result);
  assert.throws(() => assertR2AftermathReview(state, rules, input, { ...result, delay: { ...result.delay!, complete: false } }), { code: "NEEDS_RULING" });
});

test("目标的双重有效申请只返回冲突，不写入两个控制者", () => {
  const { state, input } = fixture(56);
  const point = findDeploymentEntity(state.deployments!, a)!.location;
  findDeploymentEntity(state.deployments!, b)!.location = { ...point };
  input.objectives = [{ id: "unique-target", point, claimants: ["a", "b"] }];
  const result = applyR2Aftermath(state, rules, input);
  assert.deepEqual(result.control, [{ objectiveId: "unique-target", status: "conflict" }]);
  assert.equal(result.reviewable, false);
  assert.throws(() => assertR2AftermathReview(state, rules, input, result), { code: "NEEDS_RULING" });
});

test("决定性败方无可核实撤路则暂停审签；走完合法路线才回写位置和目标", () => {
  const { state, input } = fixture(1, true);
  addRoute(state, input.b, "withdraw");
  const point = addRoute(state, input.a, "advance");
  input.objectives = [{ id: "advance-target", point, claimants: ["a", "b"] }];
  const result = applyR2Aftermath(state, rules, input);
  assert.equal(result.motion.b.reason, "route-blocked");
  assert.equal(result.motion.b.ended, 120);
  assert.equal(result.reviewable, false);
  assert.throws(() => assertR2AftermathReview(state, rules, input, result), { code: "NEEDS_RULING" });
  const readiness = findDeploymentEntity(state.deployments!, b)!.readiness!;
  readiness.route!.withdrawal = "open";
  const allowed = applyR2Aftermath(state, rules, input);
  assert.equal(allowed.reviewable, true);
  assert.equal(allowed.motion.b.status, "finished");
  assert.equal(allowed.control[0]?.owner, a);
  assert.deepEqual(findDeploymentEntity(allowed.state.deployments!, a)!.location, point);
  assertR2AftermathReview(state, rules, input, allowed);
});
