import test from "node:test";
import assert from "node:assert/strict";
import type { SeatAgentConfig } from "../src/runtime/agent-config.js";
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

function setupAgent(prefix: string) {
  const env = setupRuntime(prefix);
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const token = `${prefix}-agent-token-0123456789`;
  service.assignParticipant(host, {
    operationId: `${prefix}-assign-agent`,
    participantId: `${prefix}-agent`,
    displayName: "AI 蓝方富尔达",
    kind: "agent",
    role: "dm",
    seat: "blue:fulda",
    credential: token,
  });
  service.openRound(host, {
    operationId: `${prefix}-open`,
    reconRules: RECON_RULES,
    reconDeadlineHour: 0.25,
  });
  const configs: SeatAgentConfig[] = [{ seat: "blue:fulda", token }];
  return { env, service, configs };
}

test("DM Agent 仅交纯文本可进入待审，翻译候选需显式确认摘要，备忘不成为原文", async () => {
  const ctx = setupAgent("agent-modes-text");
  let translateCalls = 0;
  ctx.service.setCommandTranslationModel({
    name: "agent-translate-model",
    translate(context) {
      translateCalls += 1;
      assert.match(context.originalText, /本轮不主动侦察/);
      return { candidate: { kind: "none", purpose: "模型按原话翻译" } };
    },
  });
  const first = new DeliberationExecutor({
    service: ctx.service,
    seats: ctx.configs,
    model: {
      generate(context) {
        if (context.mode === "deliberate") {
          return { complete: true, memo: "PRIVATE_AGENT_MEMO_DELIBERATE" };
        }
        return {
          complete: true,
          originalText: "本轮不主动侦察",
          memo: "PRIVATE_AGENT_MEMO_PURE_TEXT",
        };
      },
    },
    maxStepsPerSeat: 2,
  });
  const firstRun = await first.runStage({ stage: "recon" });
  assert.equal(firstRun.results[0]?.recorded, 1);
  assert.equal(firstRun.results[0]?.confirmed, 0);
  assert.equal(translateCalls, 1);
  const round = ctx.service.store.readRound(0)!;
  const intents = Object.values(round.commandInterpretations ?? {});
  assert.equal(intents.length, 1);
  const pending = intents[0]!;
  assert.equal(pending.status, "awaiting_confirmation");
  assert.equal(pending.source, "dm_agent");
  assert.equal(pending.decisionSource.verified, true);
  assert.equal(pending.originalText, "本轮不主动侦察");
  assert.equal(pending.inputKind, "natural");
  assert.equal(pending.candidateSource, "translated");
  assert.equal(pending.confirmation, undefined);
  assert.equal(JSON.stringify(pending.versions).includes("PRIVATE_AGENT_MEMO_PURE_TEXT"), false);
  assert.equal(pending.originalText?.includes("PRIVATE_AGENT_MEMO"), false);

  // 第二轮模型显式核对摘要后才确认。
  const second = new DeliberationExecutor({
    service: ctx.service,
    seats: ctx.configs,
    model: {
      generate(context) {
        const current = (context.briefing as {
          currentAction?: { status: string; contentDigest?: string };
        }).currentAction;
        assert.equal(current?.status, "awaiting_confirmation");
        assert.equal(typeof current?.contentDigest, "string");
        return { complete: true, confirmDigest: current?.contentDigest };
      },
    },
  });
  const secondRun = await second.runStage({ stage: "recon" });
  assert.equal(secondRun.results[0]?.confirmed, 1);
  assert.equal(secondRun.results[0]?.status, "completed");
  assert.equal(translateCalls, 1);
  const after = ctx.service.store.readRound(0)!;
  const confirmedIntents = Object.values(after.commandInterpretations ?? {});
  assert.equal(confirmedIntents.length, 1);
  assert.equal(confirmedIntents[0]?.status, "confirmed");
  assert.equal(confirmedIntents[0]?.currentVersion, 1);
  assert.equal(confirmedIntents[0]?.confirmation?.intentVersion, 1);
  assert.equal(confirmedIntents[0]?.confirmation?.contentDigest, confirmedIntents[0]?.contentDigest);
  assert.equal(after.intake[confirmedIntents[0]!.intakeId!]?.status, "confirmed");
});

test("DM Agent 结构化直交零翻译并保持自动确认，私有备忘不进入原话或候选", async () => {
  const ctx = setupAgent("agent-modes-structured");
  let translateCalls = 0;
  ctx.service.setCommandTranslationModel({
    name: "should-not-run",
    translate() {
      translateCalls += 1;
      throw new Error("结构化直交不应调用翻译模型");
    },
  });
  const executor = new DeliberationExecutor({
    service: ctx.service,
    seats: ctx.configs,
    model: {
      generate() {
        return {
          complete: true,
          memo: "PRIVATE_AGENT_MEMO_STRUCTURED",
          candidate: {
            id: "agent-structured-none",
            kind: "none",
            purpose: "结构化直交",
          },
        };
      },
    },
  });
  const run = await executor.runStage({ stage: "recon" });
  assert.equal(translateCalls, 0);
  assert.equal(run.results[0]?.recorded, 1);
  assert.equal(run.results[0]?.confirmed, 1);
  assert.equal(run.results[0]?.status, "completed");
  const round = ctx.service.store.readRound(0)!;
  const intents = Object.values(round.commandInterpretations ?? {});
  assert.equal(intents.length, 1);
  const intent = intents[0]!;
  assert.equal(intent.status, "confirmed");
  assert.equal(intent.originalText, null);
  assert.equal(intent.inputKind, "structured");
  assert.equal(intent.candidateSource, "submitted");
  assert.equal(intent.versions[0]?.translation?.status, "skipped");
  assert.equal(intent.candidate?.id, "agent-structured-none");
  assert.equal(JSON.stringify(intent).includes("PRIVATE_AGENT_MEMO_STRUCTURED"), false);
  const intake = round.intake[intent.intakeId!]!;
  assert.equal(intake.status, "confirmed");
  assert.equal(
    JSON.stringify(intake.versions).includes("PRIVATE_AGENT_MEMO_STRUCTURED"),
    false,
  );
});
