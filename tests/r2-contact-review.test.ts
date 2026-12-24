import assert from "node:assert/strict";
import test from "node:test";
import { setReadinessRoute } from "../src/readiness/access.js";
import { initializeReadiness, parseReadinessRules } from "../src/readiness/rules.js";
import { projectR2ContactReviews, reviewR2Contact, type R2ContactReviewInput } from "../src/simulation/r2-contact-review.js";

const rules = parseReadinessRules({ schemaVersion: 1, basis: "合成接触测试" });
const ready = (organization: number) => setReadinessRoute(initializeReadiness(rules, 0, { organization }), {
  supply: "normal", withdrawal: "open", throughput: 3, evaluatedSecond: 0, source: { kind: "graph", revision: "synthesis" },
}).state;
const base: R2ContactReviewInput = { source: "PRIVATE_OBJECTIVE_SOURCE", seat: "blue:fulda", actionId: "move", second: 0,
  authorization: "active", screen: true, encounter: true, underAttack: false, withinTask: true,
  observation: { targetRef: "PRIVATE_OBSERVATION_TARGET", level: "identified", knownSecond: 0, basisRef: "PRIVATE_REPORT" },
  attempt: { mode: "direct", targetRef: "PRIVATE_OBSERVATION_TARGET", range: "inside", available: true, resourceRef: "PRIVATE_POOL", durationSeconds: 10 },
  readiness: ready(80), rules,
};

test("接触不授予发现或交火；范围、现时目标、射程、库存与战备分别核验", () => {
  assert.equal(reviewR2Contact(base).receipt.action, "eligible");
  assert.equal(reviewR2Contact({ ...base, attempt: undefined }).receipt.action, "continue");
  assert.equal(reviewR2Contact({ ...base, authorization: "avoid", attempt: undefined }).receipt.action, "seek-detour");
  assert.equal(reviewR2Contact({ ...base, authorization: "self-defense" }).authorization, "denied");
  assert.equal(reviewR2Contact({ ...base, authorization: "self-defense", underAttack: true }).receipt.action, "eligible");
  assert.equal(reviewR2Contact({ ...base, authorization: "screen", screen: false }).authorization, "denied");
  assert.equal(reviewR2Contact({ ...base, withinTask: false }).authorization, "denied");
  assert.equal(reviewR2Contact({ ...base, observation: { ...base.observation!, knownSecond: 10 } }).receipt.reason, "no-verified-target");
  assert.equal(reviewR2Contact({ ...base, attempt: { ...base.attempt!, range: "outside" } }).receipt.reason, "out-of-range");
  assert.equal(reviewR2Contact({ ...base, attempt: { ...base.attempt!, available: false } }).receipt.reason, "resource-unavailable");
  assert.equal(reviewR2Contact({ ...base, attempt: { ...base.attempt!, range: undefined } }).receipt.action, "needs-ruling");
  assert.equal(reviewR2Contact({ ...base, readiness: ready(34) }).receipt.reason, "very-low");
  assert.equal(reviewR2Contact({ ...base, readiness: ready(14), underAttack: true }).receipt.reason, "collapse");
});

test("远程干扰单列，行动回执不泄露客观来源与对方证据", () => {
  const remote = reviewR2Contact({ ...base, screen: false, encounter: false, attempt: { ...base.attempt!, mode: "disturbance" } });
  assert.equal(remote.direct, undefined);
  assert.equal(remote.disturbance?.mode, "disturbance");
  const rows = [remote, reviewR2Contact({ ...base, seat: "red:fulda", actionId: "hidden-enemy-action" })];
  const player = projectR2ContactReviews(rows, "blue:fulda");
  assert.equal(player.length, 1);
  assert.doesNotMatch(JSON.stringify(player), /PRIVATE|hidden-enemy-action/);
});
