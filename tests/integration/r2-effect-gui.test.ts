import assert from "node:assert/strict";
import test from "node:test";
import { listenViewerServer } from "../../src/viewer/server.js";
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from "../r2-campaign-helpers.js";
import { findChromium, launchChromium } from "../browser-helpers.js";
import { a, b } from "../r2-isolated-helpers.js";

test("R2 指挥所：实场局部裁定、窄屏填写、只有主裁可生成待独审候选", async t => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") return t.skip("缺少 Chromium 或 WebSocket");
  const env = createR2CampaignSample();
  const { service, host } = env;
  const reviewer = env.principals.gm2!;
  openR2Round(service, host, 16);
  const apply = (actor: typeof host, action: string, input: Record<string, unknown> = {}) => service.reviewAct(actor, {
    action, operationId: `fixture-review-${action}`, expectedVersion: service.reviewGet(actor).version, ...input,
  });
  apply(host, "start", { judgeId: host.participantId, reviewerId: reviewer.participantId });
  for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, 16, "recon");
  publishR2Recon(service, host, 16);
  for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, 16, "orders", seat === "blue:fulda" ? {
    actionId: "gui-march", targetUnit: a, type: "move", parameters: { routeLaneIds: ["blue-route-1"], engagementAuthorization: "active", objectiveIds: ["blue-goal"] },
  } : seat === "red:fulda" ? { actionId: "gui-hold", targetUnit: b, type: "defend" } : undefined);
  service.freezeOrders(host, { operationId: "effect-gui-freeze" });
  apply(reviewer, "seal", { prediction: "核对本场冻结原令", checks: service.reviewGet(reviewer).orders.map(order => ({ id: order.id, note: "检查时窗和来源" })) });
  const run = service.runTrial(host, { operationId: "effect-gui-open-trial", refereeInput: env.referee(16) });
  assert.equal(run.status, "completed");
  const original = service.store.readTrial(16, run.trialId)!.result.r2!.engagements[0]!;
  apply(host, "revise", { scope: "local", eventIds: [original.contest], reason: "复核地形和损失" });
  const viewer = await listenViewerServer({ saveDir: env.saveDir, runtime: service, port: 0 });
  t.after(() => viewer.close());
  const denied = await fetch(new URL("/api/runtime/call", viewer.url), {
    method: "POST", headers: { Authorization: `Bearer ${env.tokens["blue:fulda"]}`, "Content-Type": "application/json" },
    body: JSON.stringify({ method: "r2_adjudication_trial", input: { sourceTrialId: run.trialId, expectedVersion: service.reviewGet(host).version,
      operationId: "opponent-trial", rulings: [{ eventId: original.contest, operationId: "fake-ruling", basis: "不得采用", scene: "city" }] } }),
  });
  assert.equal(denied.status, 403);
  const browser = await launchChromium(executable);
  t.after(() => browser.close());
  const js = (body: string) => browser.evaluate(`(() => {const q = s => document.querySelector(s); ${body}})()`);
  await browser.viewport(1366, 820);
  await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
  await browser.waitFor("!!document.querySelector('#review-desk-toggle') && document.readyState === 'complete'", 15000);
  await js("q('#review-desk-toggle').click()");
  await browser.waitFor("!!document.querySelector('#rd-r2-event') && !document.querySelector('#review-refresh').disabled", 15000);
  await js("q('#rd-r2-event').closest('details').open=true; q('#rd-r2-scene').value='forest'");
  await browser.viewport(390, 780);
  await js("q('#rd-r2-loss-a').value='2'; q('#rd-r2-basis').value='工作台合成裁定'; q('#rd-r2-submit').click()");
  await browser.waitFor("Array.from(document.querySelectorAll('#review-controls summary')).some(node => node.textContent.includes('R2 已采用效果')) && !document.querySelector('#rd-r2-submit')", 15000);
  const review = service.reviewGet(host);
  assert.equal(review.stage, "review");
  const adopted = service.store.readTrial(16, review.trialId!)!.result.r2!.engagements[0]!;
  assert.equal(adopted.dice.roll, original.dice.roll);
  assert.equal(adopted.terrainRuling?.adopted, "forest");
  assert.equal(adopted.losses.find(row => row.nodeId === a && !row.equipmentId)?.whole, 2);
  assert.throws(() => service.signTrial(host, { operationId: "premature-gui-sign" }), { code: "INVALID_ROUND_STATE" });
  assert.deepEqual(browser.getExceptions(), []);
});