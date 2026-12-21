import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScenario } from '../../src/scenario/loader.js';
import { reforgerGateAt } from '../../src/reforger/guards.js';

test("5.3 返德者换装门槛与 1980 动员计划兼容", () => {
  const state = loadScenario().openingState;
  const reforger = state.reforger!;
  assert.equal(reforger.planVersion, "reforger-1980-v1");
  const fourId = reforger.recipients["NATO-4ID"]!;
  assert.equal(reforgerGateAt(state, fourId, 60).mobilizeAllowed, false);
  assert.equal(reforgerGateAt(state, fourId, 60).allowed, false);
  assert.equal(reforgerGateAt(state, fourId, 72).mobilizeAllowed, true);
  assert.equal(reforgerGateAt(state, fourId, 72).allowed, false);
  assert.equal(reforgerGateAt(state, fourId, 96).allowed, true);
  const approvedPlans = state.mobilization!.plans.filter((plan) => plan.approval === "approved");
  assert.equal(approvedPlans.length, 15);
  assert.equal(approvedPlans.some((plan) => plan.motherId === "NATO-4ID"), false);
  assert.equal(reforger.reconciliation.some((item) => item.scope === "group"), true);
});

test("双方核定动员计划与核查表一致", () => {
  const scenario = loadScenario();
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
  assert.equal(sumInitialPersonnel, 130881);
  assert.equal(sumTargetPersonnel, 225718);
});
