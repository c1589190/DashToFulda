import test from "node:test";
import assert from "node:assert/strict";
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import { setupRuntime, TOKENS } from "./runtime-helpers.js";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';

function setup() {
  const env = setupRuntime("agent-review", { seats: false });
  const { service, host } = env;
  const seats = SEAT_IDS.map(seat => {
    const dm = service.assignParticipant(host, {
      operationId: `appoint-${seat}`, displayName: seat, kind: "agent", role: "dm", seat,
    });
    return { seat, token: dm.credential! };
  });
  service.openRound(host, { operationId: "open" });
  const first = seats[0]!;
  return { ...env, seats, first, dm: service.authenticate(first.token) };
}

const decision = { complete: true, candidate: { id: "dm-choice", kind: "none" } };

test('默认席位研判能超过旧的八步和十二次请求，不影响显式预算', async () => {
  const { service, first } = setup();
  let calls = 0;
  const executor = new DeliberationExecutor({ service, seats: [first], model: { generate() {
    calls++;
    return calls <= 12 ? { complete: false, memory: { facts: [`核对第 ${calls} 项`] } } : { ...decision, submit: true };
  } } });
  const run = await executor.runStage({ stage: 'recon' });
  assert.ok(run.metrics.modelCalls > 12);
  assert.equal(run.metrics.budgetExhausted, false);
  assert.equal(run.counts.completed, 1);
});

test("全席排队也不能超过全局预算，单独登记研判不等于完成交单", async () => {
  const { service, seats } = setup();
  const executor = new DeliberationExecutor({ service, seats, concurrency: 1, maxModelCalls: 2,
    maxStepsPerSeat: 1, model: { generate: () => ({ complete: true, memo: "已阅" }) } });
  const run = await executor.runStage({ stage: "recon" });
  assert.equal(run.metrics.modelCalls, 2);
  assert.equal(run.metrics.budgetExhausted, true);
  assert.equal(run.counts.completed, 0);
});

test("主推在模型执行中接管并代记完成，迟到的回复和重跑均不再交单", async () => {
  const { service, first, host, dm } = setup();
  const executor = new DeliberationExecutor({ service, seats: [first], model: { generate() {
    service.controlActivity(host, { operationId: "takeover", seat: first.seat, action: "complete" });
    return { ...decision, memory: { facts: ["迟到回复"] } };
  } } });
  const run = await executor.runStage({ stage: "recon" });
  assert.equal(run.results[0]?.status, "human_takeover");
  assert.equal((await executor.runStage({ stage: "recon" })).metrics.modelCalls, 0);
  assert.deepEqual(service.getDecisionMemory(dm).facts, []);
  assert.equal(Object.keys(service.store.readRound(0)!.intake).length, 0);
  assert.throws(() => service.actionRecord(dm, { operationId: "late", stage: "recon", seat: first.seat,
    candidate: { kind: "none" } }), { code: "PERMISSION_DENIED" });
});

test("侦察阶段不允许提前登记正式命令研判或调用正式命令模型", async () => {
  const { service, first, dm } = setup();
  const executor = new DeliberationExecutor({ service, seats: [first] });
  assert.equal((await executor.runStage({ stage: "orders" })).metrics.modelCalls, 0);
  assert.throws(() => service.completeActivity(dm, { operationId: "early", stage: "orders" }),
    { code: "INVALID_ROUND_STATE" });
});

test("已有待确认稿时，模型提交另一候选不能静默确认原稿", async () => {
  const { service, first, dm, host } = setup();
  service.grantDelegation(host, { operationId: "grant", delegateParticipantId: "ga-1", seats: [first.seat] });
  const draft = service.actionRecord(service.authenticate(TOKENS.ga), {
    operationId: "draft", stage: "recon", seat: first.seat, candidate: { id: "ga-choice", kind: "none" },
  });
  const run = await new DeliberationExecutor({ service, seats: [first], model: { generate: () => decision } })
    .runStage({ stage: "recon" });
  assert.equal(service.actionGet(dm, { intakeId: draft.intakeId }).status, "awaiting_confirmation");
  assert.equal(run.counts.completed, 0);
  const accepted = await new DeliberationExecutor({ service, seats: [first], model: { generate(ctx) {
    const reviewed = ctx.briefing.currentAction as { contentDigest: string };
    return { confirmDigest: reviewed.contentDigest };
  } } }).runStage({ stage: "recon" });
  assert.equal(accepted.counts.completed, 1);
  assert.equal(service.actionGet(dm, { intakeId: draft.intakeId }).status, "confirmed");
});

test("两席先研判再交单，决策时可读友席新信，私人记忆不随席位预览披露", async () => {
  const { service, seats, first, dm, host } = setup();
  const second = seats[1]!;
  const calls: string[] = [];
  const run = await new DeliberationExecutor({ service, seats: [first, second], concurrency: 1,
    model: { generate(ctx) {
      calls.push(String(ctx.mode));
      if (ctx.mode === "deliberate") {
        return { ...decision, memo: "研判", memory: { openItems: ["个人备忘"] },
          send: [{ toSeat: ctx.seat === first.seat ? second.seat : first.seat, text: "友席消息" }] };
      }
      assert.equal(ctx.inbox.length, 1);
      return { complete: true, handle: [ctx.inbox[0]!.letterId], candidate: { id: ctx.seat, kind: "none" } };
    } },
  }).runStage({ stage: "recon" });
  assert.deepEqual(calls, ["deliberate", "deliberate", "decide", "decide"]);
  assert.equal(run.counts.completed, 2);
  assert.deepEqual(service.getDecisionMemory(dm).openItems, ["个人备忘"]);
  assert.equal(JSON.stringify(service.getSeatBriefing(host, { seat: first.seat })).includes("个人备忘"), false);
});
