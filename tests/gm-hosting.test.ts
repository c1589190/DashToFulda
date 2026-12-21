import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { listenMcpHttpServer } from "../src/mcp/http.js";
import { agentJobs } from "../src/runtime/agent-jobs.js";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import { allNoneReconReferee, RECON_RULES, setupRuntime, TOKENS } from "./runtime-helpers.js";

function openOrders() {
  const env = setupRuntime("gm-preflight");
  const { service, host } = env;
  service.openRound(host, { operationId: "open", reconRules: RECON_RULES });
  for (const seat of SEAT_IDS) {
    const dm = env.principals[seat]!;
    const r = service.actionRecord(dm, { operationId: `recon-${seat}`, stage: "recon", seat, candidate: { kind: "none" } });
    service.actionConfirm(dm, { operationId: `confirm-recon-${seat}`, intakeId: r.intakeId, expectedVersion: 1 });
  }
  service.freezeRecon(host, { operationId: "freeze" });
  service.publishRecon(host, { operationId: "publish", referee: allNoneReconReferee(0) });
  return env;
}

test("总部空 request 在收单时拒绝，航空任务限制总部与本方机场，预检只读", () => {
  const { service, host, principals, scenario } = openOrders();
  const share = scenario.rounds[0]!.orderSubmissions.find(s => s.seat === "red:hq")!.airOrders![0]!;
  const before = service.store.readRound(0);
  for (const [kind, seat, airOrders, code] of [
    ["request", "red:hq", undefined, "INVALID_ORDER"],
    ["command", "blue:hq", undefined, "INVALID_ORDER"],
    ["hold", "red:fulda", [share], "ORDER_UNAUTHORIZED"],
    ["hold", "blue:hq", [share], "ORDER_UNAUTHORIZED"],
    ["hold", "red:hq", [share, share], "INVALID_ORDER"],
  ] as const) {
    assert.throws(() => service.actionRecord(principals[seat]!, { operationId: `invalid-${seat}-${kind}`,
      stage: "orders", seat, candidate: { kind, units: [], airOrders: airOrders && [...airOrders] } }), { code });
  }
  assert.throws(() => service.preflightOrders(principals["red:hq"]!), { code: "PERMISSION_DENIED" });
  assert.equal(service.preflightOrders(host).issues.length, SEAT_IDS.length);
  assert.deepEqual(service.store.readRound(0), before);
});

test("正式命令预检和冻结摘要相同，工作表绑定总部决定，批量送达原子且幂等", () => {
  const { service, host, principals, scenario } = openOrders();
  const round = scenario.rounds[0]!;
  for (const { seat, id, kind, units, publicIntent, airOrders } of round.orderSubmissions) {
    const dm = principals[seat]!;
    const actions = seat === "red:fulda" ? [{ actionId: "contact", type: "move", targetUnit: "blue-11acr" }] : undefined;
    const r = service.actionRecord(dm, { operationId: `order-${seat}`, stage: "orders", seat,
      candidate: { id, kind, units, publicIntent, airOrders, actions } });
    service.actionConfirm(dm, { operationId: `confirm-${seat}`, intakeId: r.intakeId, expectedVersion: 1 });
  }
  const check = service.preflightOrders(principals.gm!);
  assert.equal(check.ready, true);
  const frozen = service.freezeOrders(host, { operationId: "orders", expectedVersion: check.version });
  assert.equal(check.digest, frozen.frozenDigest);
  const sheet = service.prepareAdjudication(host);
  assert.equal(sheet.counts.shares, 5);
  assert.equal(sheet.conflicts[0]?.code, "POSSIBLE_CONTACT");
  assert.throws(() => service.prepareAdjudication(principals["blue:hq"]!), { code: "PERMISSION_DENIED" });
  const bad = structuredClone(round.referee);
  bad.air.shares[0]!.sorties++;
  assert.throws(() => service.runTrial(host, { operationId: "bad", refereeInput: bad }), { code: "AIR_ORDER_MISMATCH" });
  const input = structuredClone(round.referee);
  input.air.shares = sheet.refereeTemplate.air.shares;
  service.runTrial(host, { operationId: "trial", refereeInput: input });
  service.signTrial(host, { operationId: "sign" });
  service.publishRound(host, { operationId: "commit" });
  const batch = { openingHour: 0, seats: [...SEAT_IDS] };
  assert.equal(service.exportReportBatch(host, batch).reports.length, SEAT_IDS.length);
  assert.throws(() => service.exportReportBatch(principals["red:hq"]!, batch), { code: "PERMISSION_DENIED" });
  const deliveries = SEAT_IDS.map(seat => ({ seat, reportId: `report-${seat}` }));
  const attempt = { operationId: "all", openingHour: 0, deliveries };
  assert.throws(() => service.deliverReportBatch(host, { ...attempt, deliveries: [...deliveries, deliveries[0]!] }),
    { code: "REPORT_ALREADY_DELIVERED" });
  assert.equal(service.store.readRound(0)!.reportDeliveries.length, 0);
  const delivered = service.deliverReportBatch(host, attempt);
  assert.equal(delivered.counts.deliveries, SEAT_IDS.length);
  assert.deepEqual(service.deliverReportBatch(host, attempt), delivered);
  assert.deepEqual(service.getRoundStatus(host).blockers, []);
});

test("MCP 主推后台调度，失败重试只补交未确认席位，任务跨重启可查询", async t => {
  const env = setupRuntime("gm-jobs", { seats: false });
  const { service, host } = env;
  const seat = "red:hq";
  const token = "fixture-only-hq-token";
  service.assignParticipant(host, { operationId: "assign", participantId: "dm-hq", role: "dm", seat,
    displayName: "总部", kind: "agent", credential: token });
  service.openRound(host, { operationId: "open", reconRules: RECON_RULES });
  const jobs = agentJobs(service);
  let calls = 0;
  jobs.configure({ seats: [{ seat, token }], model: { generate(c) {
    if (++calls === 1) throw Error("private");
    c.onUsage?.(10);
    return c.mode === "deliberate" ? { complete: true, memo: "ok" } : { complete: true, candidate: { kind: "none" }, submit: true };
  } } });
  const running = await listenMcpHttpServer({ service, port: 0 });
  const client = new Client({ name: "gm-test", version: "1" });
  t.after(async () => { await client.close(); await running.close(); });
  await client.connect(new StreamableHTTPClientTransport(new URL(running.url), {
    requestInit: { headers: { Authorization: `Bearer ${TOKENS.host}` } },
  }));
  const names = (await client.listTools()).tools.map(tool => tool.name);
  for (const name of ["agent_run_stage", "agent_run_status", "agent_retry", "round_preflight", "adjudication_prepare",
    "report_export_batch", "report_deliver_batch"]) assert.ok(names.includes(name));
  const args = { operationId: "run", stage: "recon" as const, openingHour: 0, seats: [seat] as (typeof seat)[] };
  assert.throws(() => jobs.start(env.principals.gm!, args), { code: "PERMISSION_DENIED" });
  async function call(name: string, input: Record<string, unknown>) {
    const r = await client.callTool({ name, arguments: input });
    assert.ok(!r.isError, JSON.stringify(r.content));
    return JSON.parse((r.content as { text: string }[])[0]!.text);
  }
  async function finish(operationId: string) {
    for (let i = 0; i < 40; i++) {
      const status = await call("agent_run_status", { operationId });
      if (status.status !== "running") return status;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("任务超时");
  }
  await call("agent_run_stage", args);
  const failed = await finish("run");
  assert.equal(failed.result.results[0].status, "error");
  assert.ok(!JSON.stringify(failed).includes("private"));
  await call("agent_retry", { ...args, operationId: "again" });
  const done = await finish("again");
  assert.equal(done.result.counts.completed, 1);
  assert.equal(done.reportedTokens, 20);
  await call("agent_retry", { ...args, operationId: "again" });
  assert.equal(calls, 3);
  assert.equal(agentJobs(env.restart()).status(host, "again").calls, 2);
});
