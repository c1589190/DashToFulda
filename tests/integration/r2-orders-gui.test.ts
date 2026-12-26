import assert from "node:assert/strict";
import test from "node:test";
import { listenViewerServer } from "../../src/viewer/server.js";
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from "../r2-campaign-helpers.js";
import { findChromium, launchChromium } from "../browser-helpers.js";
import { a, b } from "../r2-isolated-helpers.js";
import { forkFromOpening, upgradeEnv } from '../timeline-helpers.js';

test("R2 座席页面在窄屏登记自动选路原令，桌面查发布回执，越权和只读不可录入", async t => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") return t.skip("缺少 Chromium 或 WebSocket");
  const env = createR2CampaignSample({retreat:true});
  const { service, host } = env;
  openR2Round(service, host, 16);
  for (const seat of env.seatIds) submitR2Order(service, env.principals[seat]!, seat, 16, "recon");
  publishR2Recon(service, host, 16);
  const options = { saveDir: env.saveDir, runtime: service, port: 0 };
  const viewer = await listenViewerServer(options), readonly = await listenViewerServer({ ...options, readOnly: true });
  t.after(async () => { await viewer.close(); await readonly.close(); });
  const invoke = (method: string, input: Record<string, unknown>, url = viewer.url) => fetch(new URL("/api/runtime/call", url), {
    method: "POST", headers: { Authorization: `Bearer ${env.tokens["blue:fulda"]}`, "Content-Type": "application/json" },
    body: JSON.stringify({ method, input }),
  });
  assert.equal((await invoke("seat_briefing", { seat: "red:fulda" })).status, 403);
  assert.equal((await invoke("action_record", { seat: "blue:fulda" }, readonly.url)).status, 405);
  const browser = await launchChromium(executable);
  t.after(() => browser.close());
  const js = (body: string) => browser.evaluate(`(() => {const q = s => document.querySelector(s); ${body}})()`);
  const connect = async () => js(`q('#seat').value='blue:fulda'; q('#token').value=${JSON.stringify(env.tokens["blue:fulda"])}; q('#connect button').click()`);
  await browser.viewport(390, 780);
  const page = new URL("/r2-orders.html", viewer.url).href;
  await browser.evaluate(`location.href=${JSON.stringify(page)}`);
  await browser.waitFor("!!document.querySelector('#connect') && document.readyState==='complete'", 20000);
  await connect();
  await browser.waitFor("!document.querySelector('#orders').hidden && !document.querySelector('#orders').inert", 15000);
  assert.equal(await js("return document.documentElement.scrollWidth <= innerWidth"), true);
  await js(`q('#unit').value=${JSON.stringify(a)}; q('#unit').dispatchEvent(new Event('change')); const route=q('#route');
    route.value=Array.from(route.options).find(row=>JSON.parse(row.value).destination?.lon===10.06).value;
    q('#authorization').value='avoid';`);
  assert.equal(await js(`return !q('#retreat-field').hidden && !q('#withdraw-option').hidden && q('#retreat').value===''`),true);
  await js(`q('#retreat').value=Array.from(q('#retreat').options).find(o=>o.text.includes('west')).value`);
  assert.equal(await js(`return q('#tactic')?.value`), '');
  await js(`q('#tactic').value='preserve'; q('#record').click()`);
  await browser.waitFor("!document.querySelector('#confirm').disabled && !document.querySelector('#orders').inert", 15000);
  await js("q('#confirm').click()");
  await browser.waitFor("document.querySelector('#receipt').textContent.includes('已确认')", 15000);
  for (const seat of env.seatIds) if (seat !== "blue:fulda") submitR2Order(service, env.principals[seat]!, seat, 16, "orders", seat === "red:fulda" ?
    { actionId: "red-gui-private", type: "defend", targetUnit: b } : undefined);
  service.freezeOrders(host, { operationId: "r2-orders-gui-freeze" });
  const parameters = service.store.readRound(16)!.frozenOrders!.decisions['blue:fulda']!.actions![0]!.parameters!;
  assert.deepEqual(parameters.withdrawalDestination,{lon:9.96,lat:0});
  assert.deepEqual(parameters.destination,{lon:10.06,lat:0});
  const binding = parameters.tacticBinding;
  assert.equal((binding as { preset: string }).preset, 'preserve');
  assert.equal((binding as { source: string }).source, 'explicit');
  assert.equal(service.runTrial(host, { operationId: "r2-orders-gui-trial", refereeInput: env.referee(16) }).status, "completed");
  service.signTrial(host, { operationId: "r2-orders-gui-sign" });
  service.publishRound(host, { operationId: "r2-orders-gui-publish" });
  await browser.viewport(1366, 820);
  await connect();
  await browser.waitFor("!document.querySelector('#export').hidden && !document.querySelector('#export').inert", 15000);
  await js("q('#hour').value='16'; q('#export button').click()");
  await browser.waitFor("!document.querySelector('#download').disabled", 15000);
  const exported = await js("return JSON.parse(q('#report').textContent)") as Array<{ route: { source: string }; movement: Array<{ arrived: { lon: number } }> }>;
  assert.equal(exported[0]?.route.source, "selected");
  assert.equal(exported[0]?.movement.at(-1)?.arrived.lon, 10.06);
  assert.doesNotMatch(JSON.stringify(exported), /red-gui-private|basisRef|reportRef/);
  upgradeEnv(env);
  const branch = forkFromOpening(env);
  const original = service.listTimelineNodes(host).formal.headNodeId;
  const replay = service.startTimelineReplay(host, { operationId: 'retry-line', branchId: branch.branchId, targetNodeId: original });
  const pending = replay.pendingItems[0]!;
  const alternate = service.resumeTimelineReplay(host, { operationId: 'approve-line', replayId: replay.replayId, expectedVersion: replay.version,
    resolution: { action: 'sign', trialId: pending.trialId, resultDigest: pending.resultDigest } });
  const comparison = service.compareTimelineNodes(host, { fromNodeId: original, toNodeId: alternate.branch.headNodeId });
  service.activateTimelineBranch(host, { operationId: 'activate-line', branchId: branch.branchId, nodeId: alternate.branch.headNodeId,
    expectedFormalHeadNodeId: original, expectedTargetRevision: alternate.branch.revision,
    approval: { reason: '核对切线回执', comparisonDigest: comparison.comparisonDigest } });
  await js(`q('#download').click()`);
  await browser.waitFor(`document.querySelector('#status').textContent.includes('战报已过期')`, 10000);
  assert.equal(await js(`return q('#download').disabled && !q('#report').textContent`), true);
  await js(`q('#export button').click()`);
  await browser.waitFor(`!document.querySelector('#download').disabled`, 10000);
  service.assignParticipant(host, { operationId: 'replace-dm', participantId: 'new-acting', displayName: '合成接任', kind: 'human', role: 'dm', seat: 'blue:fulda' });
  await js(`q('#download').click()`);
  await browser.waitFor(`document.querySelector('#export').hidden`, 10000);
  assert.equal(await js(`return q('#download').disabled && !q('#report').textContent`), true);
  assert.deepEqual(browser.getExceptions(), []);
});
