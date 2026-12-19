import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { initializeStore, loadPublishedCampaign, loadPublishedChain, readCurrentPointer } from "../src/storage/campaign-store.js";
import { commitTrial } from "../src/storage/commit.js";
import { computeResultDigest, signTrial, verifySignature } from "../src/simulation/signing.js";
import { digestOf } from "../src/storage/digest.js";
import { makeTempDir } from "./helpers.js";
import { mobilizationReferee } from "./mobilization-helpers.js";
import { makePlan, makeState, ordersWithActions, runRound, assertConservation } from "./reforger-helpers.js";

test("5.1 快照外置计划、历史留来源/前后值、摘要与签署绑定库存损坏事件", () => {
  const bigPlan = makePlan({ notice: "x".repeat(20000) });
  const opening = makeState(bigPlan);
  const saveDir = makeTempDir("reforger-persist");
  initializeStore(saveDir, opening);
  const rawOpening = JSON.parse(readFileSync(join(saveDir, "opening.json"), "utf8"));
  assert.equal(rawOpening.state.reforger.plan.$resource, "reforger-plan");
  assert.match(rawOpening.state.reforger.plan.path, /^resources\/reforger-plans\//);
  assert.equal(existsSync(join(saveDir, rawOpening.state.reforger.plan.path)), true);
  const loadedOpening = loadPublishedCampaign(saveDir, { log: false }).state;
  assert.equal(loadedOpening.reforger?.planVersion, "reforger-test-v1");
  assert.equal(loadedOpening.reforger?.plan.notice?.length, 20000);

  const state = makeState(makePlan());
  const saveDir2 = makeTempDir("reforger-persist2");
  initializeStore(saveDir2, structuredClone(state));
  const baseReferee = mobilizationReferee(state, {
    events: [
      {
        eventId: "dmg-history",
        type: "depotDamage",
        side: "red",
        depotId: "s1",
        effectiveHour: 1,
        sourceRef: "ruling-history",
        rulingRef: "ruling-history",
        rulingVersion: 1,
        damageRateBps: 417,
        basis: "RULING_SECRET_BASIS",
      },
    ],
    worksheet: {
      rulings: [{ rulingId: "ruling-history", basis: "RULING_SECRET_BASIS", phase: "3C", ruleClause: "test", adoptedValue: {} }],
    },
  });
  const orders = ordersWithActions(state);
  const { result, frozenOrders } = { ...runRound(state, baseReferee, { orders }), frozenOrders: orders };
  const signature = signTrial(result, { id: "gm-reforger", role: "gm" });
  const committed = commitTrial({
    saveDir: saveDir2,
    result,
    signature,
    frozenOrders,
    refereeInput: baseReferee,
  });
  assert.equal(committed.status, "committed");
  const saved4 = loadPublishedCampaign(saveDir2, { log: false }).state;
  assert.equal(saved4.hour, 4);
  assert.equal(saved4.reforger!.depots.s1?.models.tank?.destroyed ?? 0, 2);
  assert.equal(saved4.reforger!.recipients.ua!.issued.tank ?? 0, 0);
  assertConservation(saved4);
  const chain = loadPublishedChain(saveDir2);
  assert.equal(chain.rounds.length, 1);
  const reforgerHistory = chain.rounds[0]!.history.r1?.reforger;
  assert.equal(reforgerHistory?.planVersion, "reforger-test-v1");
  assert.equal(reforgerHistory?.events.length, 1);
  assert.equal(reforgerHistory?.events[0]?.type, "depotDamage");
  assert.equal((reforgerHistory?.events[0] as { depotId?: string }).depotId, "s1");
  assert.equal((reforgerHistory?.events[0] as { sourceRef?: string }).sourceRef, "ruling-history");
  assert.equal((reforgerHistory?.events[0] as { totals?: { destroyed?: number } }).totals?.destroyed, 2);
  const snapshotText = JSON.stringify(chain.rounds[0]!.history.stateAfter);
  assert.equal(snapshotText.includes("RULING_SECRET_BASIS"), false);
  assert.equal(snapshotText.includes("frozenOrders"), false);

  // 重复提交同一签署不重复发放/扣库。
  const duplicate = commitTrial({
    saveDir: saveDir2,
    result,
    signature,
    frozenOrders,
    refereeInput: baseReferee,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(duplicate.clockAdvanced, false);
  assert.equal(readCurrentPointer(saveDir2).historyPaths.length, 1);
  assert.equal(loadPublishedCampaign(saveDir2, { log: false }).state.reforger!.depots.s1?.models.tank?.destroyed ?? 0, 2);

  // 修改已裁定损毁率后重算，旧签署失效，正式状态在提交前不变。
  const changedReferee = structuredClone(baseReferee);
  const eventList = (changedReferee.r1 as { events: Array<Record<string, unknown>> }).events;
  eventList[0]!.damageRateBps = 5000;
  const changed = runRound(state, changedReferee, { orders }).result;
  assert.notEqual(computeResultDigest(changed), computeResultDigest(result));
  assert.throws(() => verifySignature(changed, signature));
  assert.equal(loadPublishedCampaign(saveDir2, { log: false }).state.hour, 4);
  assert.equal(loadPublishedCampaign(saveDir2, { log: false }).state.reforger!.depots.s1?.models.tank?.destroyed ?? 0, 2);
  const changedSignature = signTrial(changed, { id: "gm-reforger", role: "gm" });
  const otherDir = makeTempDir("reforger-persist-recalc");
  initializeStore(otherDir, structuredClone(state));
  const changedOrders = ordersWithActions(state);
  commitTrial({
    saveDir: otherDir,
    result: changed,
    signature: changedSignature,
    frozenOrders: changedOrders,
    refereeInput: changedReferee,
  });
  const recalculated = loadPublishedCampaign(otherDir, { log: false }).state;
  assert.ok((recalculated.reforger!.depots.s1?.models.tank?.destroyed ?? 0) > 2);
  assertConservation(recalculated);
});

test("5.1 换装中途另起进程续推与连续运行一致，重复提交不重复发放", () => {
  const plan = makePlan({
    recipients: makePlan().recipients.map((recipient, index) => ({
      ...recipient,
      arrivalHour: 0,
      refitEndHour: 20,
      assemblyHour: 22,
      availableHour: 22,
      airliftDeliveryHour: 22,
      ...(index === 0 ? {} : { arrivalHour: 2 }),
    })),
  });
  const opening = makeState(plan);
  const continuousDir = makeTempDir("reforger-continuous");
  const restartBaseDir = makeTempDir("reforger-restart");
  initializeStore(continuousDir, structuredClone(opening));
  initializeStore(restartBaseDir, structuredClone(opening));

  const state0 = opening;
  const referee0 = mobilizationReferee(state0);
  const first = runRound(state0, referee0, { trialId: "r0" });
  const sig0 = signTrial(first.result, { id: "gm-r0", role: "gm" });
  for (const dir of [continuousDir, restartBaseDir]) {
    commitTrial({
      saveDir: dir,
      result: first.result,
      signature: sig0,
      frozenOrders: first.orders,
      refereeInput: referee0,
    });
  }
  const state4 = loadPublishedCampaign(continuousDir, { log: false }).state;
  assert.equal(state4.reforger!.recipients.ua!.issued.tank, 20);
  const referee1 = mobilizationReferee(state4);
  const orders1 = ordersWithActions(state4);
  const second = runRound(state4, referee1, { trialId: "r1", orders: orders1 });
  const sig1 = signTrial(second.result, { id: "gm-r1", role: "gm" });
  commitTrial({
    saveDir: continuousDir,
    result: second.result,
    signature: sig1,
    frozenOrders: orders1,
    refereeInput: referee1,
  });
  const continuousState8 = loadPublishedCampaign(continuousDir, { log: false }).state;
  const continuousHistory = loadPublishedChain(continuousDir);

  const script = `
    import { readFileSync } from 'node:fs';
    import { loadPublishedCampaign } from './dist/src/storage/campaign-store.js';
    import { freezeOrders } from './dist/src/orders/freeze.js';
    import { activeSeats } from './dist/src/model/types.js';
    import { runTrial } from './dist/src/simulation/trial.js';
    import { signTrial } from './dist/src/simulation/signing.js';
    import { commitTrial } from './dist/src/storage/commit.js';
    import { loadPublishedChain } from './dist/src/storage/campaign-store.js';
    import { digestOf } from './dist/src/storage/digest.js';
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const state = loadPublishedCampaign(input.saveDir, { log: false }).state;
    const candidates = activeSeats(state.formations).map((seat) => ({
      id: 'order-' + seat + '-' + state.hour, campaignId: state.campaignId, turn: state.hour, seat,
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
      tree: state.formations, assignments: state.commandAssignments, state,
    });
    const result = runTrial(state, frozenOrders, input.referee, { trialId: 'r1-resume' });
    const signature = signTrial(result, { id: 'gm-resume', role: 'gm' });
    const commit = commitTrial({
      saveDir: input.saveDir, result, signature, frozenOrders, refereeInput: input.referee,
    });
    const next = loadPublishedCampaign(input.saveDir, { log: false }).state;
    process.stdout.write(JSON.stringify({
      stateDigest: digestOf(next),
      projectionDigest: digestOf(result.r1.seatProjections),
      historyDigest: digestOf(loadPublishedChain(input.saveDir).rounds.map((item) => item.history.digest)),
    }));
  `;
  const compiledScript = script.replaceAll('./dist/src/', new URL('../src/', import.meta.url).href);
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", compiledScript], {
    input: JSON.stringify({ saveDir: restartBaseDir, referee: referee1 }),
    encoding: "utf8",
    timeout: 20000,
  });
  const resumed = JSON.parse(output) as Record<string, string>;
  assert.equal(resumed.stateDigest, digestOf(continuousState8));
  assert.equal(resumed.projectionDigest, digestOf(second.result.r1!.seatProjections));
  assert.equal(
    resumed.historyDigest,
    digestOf(continuousHistory.rounds.map((item) => item.history.digest)),
  );
  const restartState = loadPublishedCampaign(restartBaseDir, { log: false }).state;
  assert.deepEqual(restartState.reforger, continuousState8.reforger);
  assert.equal(continuousHistory.rounds[1]!.history.r1?.reforger?.recipients[0]?.issued.tank, 40);
  // 重复提交同一签署仍为 duplicate，不追加发放。
  const duplicate = commitTrial({
    saveDir: continuousDir,
    result: second.result,
    signature: sig1,
    frozenOrders: orders1,
    refereeInput: referee1,
  });
  assert.equal(duplicate.status, "duplicate");
  assert.deepEqual(loadPublishedCampaign(continuousDir, { log: false }).state.reforger, continuousState8.reforger);
});
