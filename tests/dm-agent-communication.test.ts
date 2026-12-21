import { FIXTURE_SEATS } from "./fixture-scenario.js";
import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeError } from "../src/runtime/errors.js";
import { RECON_RULES, TOKENS, setupRuntime } from "./runtime-helpers.js";

test("同阵营定向通信、回复、待办、限时等待与敌对隔离", async () => {
  const env = setupRuntime("dm-agent-mail");
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-mail", reconRules: RECON_RULES });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);

  const contacts = service.communicationContacts(dmBlue);
  assert.equal(contacts.sameSideOnly, true);
  assert.equal(contacts.contacts.some((item) => item.seat === "blue:hq" && item.relationship === "headquarters"), true);
  assert.equal(contacts.contacts.some((item) => item.seat === "blue:northag" && item.relationship === "peer"), true);
  assert.equal(contacts.contacts.some((item) => item.seat.startsWith("red:")), false);
  assert.equal(service.communicationContacts(dmHq).contacts.some((item) => item.seat === "blue:fulda" && item.relationship === "subordinate"), true);

  assert.throws(
    () =>
      service.communicationSend(dmBlue, {
        operationId: "cross-side",
        seat: "blue:fulda",
        toSeat: "red:fulda",
        text: "敌对通信不应送达",
      }),
    (error: unknown) =>
      error instanceof RuntimeError && error.code === "CROSS_SIDE_COMMUNICATION_DENIED",
  );

  const sendInput = {
    operationId: "mail-blue-fulda-1",
    seat: "blue:fulda" as const,
    toSeat: "blue:hq" as const,
    kind: "todo" as const,
    requiresReply: true,
    text: "绝密信件正文不应写入运行日志：请确认协同重点。",
  };
  const sent = service.communicationSend(dmBlue, sendInput);
  assert.equal(sent.status, "pending");
  assert.equal(sent.requiresReply, true);
  const inboxHq = service.communicationInbox(dmHq, { status: "pending" });
  assert.equal(inboxHq.pending, 1);
  assert.equal(inboxHq.received[0]?.letterId, sent.letterId);
  assert.equal(inboxHq.received[0]?.text, sendInput.text);
  const redInbox = service.communicationInbox(dmRed, { status: "all" });
  assert.equal(JSON.stringify(redInbox).includes("绝密信件正文"), false);
  const contextHq = service.getWorkContext(dmHq);
  assert.equal(contextHq.todos.some((todo) => todo.kind === "letter_reply" && todo.id === sent.letterId), true);

  // 重启后同操作编号只返回原收据，不重复发信；改内容同编号冲突。
  service = env.restart();
  const replay = service.communicationSend(service.authenticate(env.tokens["blue:fulda"]!), sendInput);
  assert.deepEqual(replay, sent);
  assert.equal(service.communicationInbox(service.authenticate(env.tokens["blue:hq"]!), { status: "all" }).received.length, 1);
  assert.throws(
    () =>
      service.communicationSend(service.authenticate(env.tokens["blue:fulda"]!), {
        ...sendInput,
        text: "修改后的信件",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "OPERATION_CONFLICT",
  );

  // 回复自动办结原待办，并可限时等待回复。
  const dmBlue2 = service.authenticate(env.tokens["blue:fulda"]!);
  const dmHq2 = service.authenticate(env.tokens["blue:hq"]!);
  const reply = service.communicationReply(dmHq2, {
    operationId: "mail-reply-1",
    letterId: sent.letterId,
    text: "总部回复：按既定协同要点执行。",
  });
  assert.equal(reply.replyTo, sent.letterId);
  const hqAfter = service.communicationInbox(dmHq2, { status: "all" });
  const parent = hqAfter.received.find((item) => item.letterId === sent.letterId);
  assert.equal(parent?.status, "handled");
  assert.equal(parent?.repliedByLetterId, reply.letterId);
  const blueInbox = service.communicationInbox(dmBlue2, { status: "all" });
  assert.equal(blueInbox.received.some((item) => item.letterId === reply.letterId && item.replyTo === sent.letterId), true);

  const timeout = await service.communicationWait(dmRed, {
    seat: "red:fulda",
    afterSequence: 9999,
    timeoutMs: 25,
  });
  assert.equal(timeout.status, "timeout");

  const send2 = service.communicationSend(dmBlue2, {
    operationId: "mail-blue-fulda-2",
    seat: "blue:fulda",
    toSeat: "blue:hq",
    kind: "todo",
    requiresReply: true,
    text: "限时等待测试。",
  });
  const waiting = service.communicationWait(dmBlue2, {
    seat: "blue:fulda",
    replyTo: send2.letterId,
    timeoutMs: 600,
  });
  setTimeout(() => {
    service.communicationReply(dmHq2, {
      operationId: "mail-reply-2",
      letterId: send2.letterId,
      text: "限时回复到达。",
    });
  }, 20);
  const received = await waiting;
  assert.equal(received.status, "received");
  assert.equal(received.letters[0]?.replyTo, send2.letterId);

  // 正式命令阶段仍可通信，不推进正式时钟。
  for (const seat of ["blue:fulda", "blue:hq"] as const) {
    const dm = service.authenticate(env.tokens[seat]!);
    const rec = service.actionRecord(dm, {
      operationId: `recon-${seat}`,
      stage: "recon",
      seat,
      candidate: { id: `none-${seat}`, kind: "none" },
    });
    service.actionConfirm(dm, { operationId: `confirm-${seat}`, intakeId: rec.intakeId, expectedVersion: 1 });
  }
  service.communicationHandle(dmBlue2, {
    operationId: "handle-reply-1",
    letterId: reply.letterId,
  });
  service.communicationHandle(dmBlue2, {
    operationId: "handle-reply-2",
    letterId: received.letters[0]!.letterId,
  });
  assert.equal(service.communicationInbox(dmBlue2, { status: "all" }).pending, 0);
  assert.equal(
    JSON.stringify(env.sink.records).includes("绝密信件正文不应写入运行日志"),
    false,
  );
});

test("研判进度按任职恢复，主推暂停、超时与接管，未完成研判提交被记录", () => {
  const env = setupRuntime("dm-agent-deliberation");
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-delib", reconRules: RECON_RULES });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmBlueHq = service.authenticate(env.tokens["blue:hq"]!);
  const dmRed = service.authenticate(env.tokens["red:fulda"]!);

  const initial = service.getActivityStatus(host);
  assert.equal(initial.active, true);
  assert.equal(initial.stage, "recon");
  assert.equal(initial.counts.seats, FIXTURE_SEATS.length);
  assert.equal(initial.counts.completed, 0);
  assert.equal(initial.seats.every((seat) => seat.status === "pending" && seat.recordStatus === "not_started"), true);

  const completed = service.completeActivity(dmBlue, {
    operationId: "blue-fulda-complete",
    stage: "recon",
    memo: "研判备忘正文不应写入运行日志：本席完成初步判断。",
  });
  assert.equal(completed.status, "completed");
  const appointmentId = completed.appointmentId;
  assert.equal(typeof appointmentId, "string");
  assert.throws(
    () => service.completeActivity(dmBlue, { operationId: "blue-complete-again", stage: "recon" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "DELIBERATION_ALREADY_COMPLETED",
  );
  service = env.restart();
  const host2 = service.authenticate(TOKENS.host);
  const afterRestart = service.getActivityStatus(host2, { seat: "blue:fulda" });
  const blueSeat = afterRestart.seats[0]!;
  assert.equal(blueSeat.recordStatus, "completed");
  assert.equal(blueSeat.appointmentId, appointmentId);
  assert.equal(blueSeat.memo?.includes("初步判断"), true);

  // 主推暂停后不能登记完成，恢复后可继续。
  const paused = service.controlActivity(host2, {
    operationId: "pause-recon",
    stage: "recon",
    action: "pause",
    reason: "统一核对规则",
  });
  assert.equal(paused.paused, true);
  const dmHq2 = service.authenticate(env.tokens["blue:hq"]!);
  assert.throws(
    () => service.completeActivity(dmHq2, { operationId: "hq-paused", stage: "recon" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "DELIBERATION_PAUSED",
  );
  assert.equal(service.controlActivity(host2, { operationId: "resume-recon", stage: "recon", action: "resume" }).paused, false);
  assert.equal(service.completeActivity(dmHq2, { operationId: "hq-complete", stage: "recon" }).status, "completed");

  // 主推处理超时；超时席位后续直接提交时按隐式完成处理，不阻塞收单。
  const timedOut = service.controlActivity(host2, {
    operationId: "timeout-red-fulda",
    stage: "recon",
    action: "timeout",
    seat: "red:fulda",
    reason: "实时等待超时",
  });
  assert.deepEqual(timedOut.timedOut, ["red:fulda"]);
  const dmRed2 = service.authenticate(env.tokens["red:fulda"]!);
  assert.throws(
    () => service.completeActivity(dmRed2, { operationId: "red-late", stage: "recon" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "DELIBERATION_TIMED_OUT",
  );
  const recorded = service.actionRecord(dmRed2, {
    operationId: "red-record",
    stage: "recon",
    seat: "red:fulda",
    candidate: { id: "none-red-fulda", kind: "none" },
  });
  const confirmed = service.actionConfirm(dmRed2, {
    operationId: "red-confirm",
    intakeId: recorded.intakeId,
    expectedVersion: 1,
  });
  assert.equal(confirmed.status, "confirmed");
  const redStatus = service.getActivityStatus(host2, { seat: "red:fulda" }).seats[0]!;
  assert.equal(redStatus.recordStatus, "completed");
  assert.equal(redStatus.completionKind, "implicit_submission");

  // 主推接管并代记完成；换任后新 DM 重新校验可见范围并重建进度。
  const takeover = service.controlActivity(host2, {
    operationId: "takeover-red-north",
    stage: "recon",
    action: "takeover",
    seat: "red:northag",
    reason: "改为真人接管",
  });
  assert.equal(takeover.controller, "host");
  assert.equal(
    service.controlActivity(host2, {
      operationId: "complete-red-north",
      stage: "recon",
      action: "complete",
      seat: "red:northag",
      memo: "主推代记完成",
    }).status,
    "completed",
  );
  const replacement = service.assignParticipant(host2, {
    operationId: "replace-blue-fulda",
    participantId: "dm-blue-fulda-new",
    displayName: "蓝方富尔达新指挥官",
    kind: "human",
    role: "dm",
    seat: "blue:fulda",
    credential: "replacement-blue-fulda-token",
  });
  assert.ok(replacement.replacedAppointmentId);
  assert.throws(
    () => service.getWorkContext(dmBlue),
    (error: unknown) => error instanceof RuntimeError && error.code === "NO_ACTIVE_APPOINTMENT",
  );
  const newBlue = service.authenticate("replacement-blue-fulda-token");
  const newStatus = service.getActivityStatus(newBlue, { seat: "blue:fulda" }).seats[0]!;
  assert.equal(newStatus.appointmentId, replacement.appointment.appointmentId);
  assert.equal(newStatus.status, "pending");
  assert.equal(newStatus.recordStatus, "not_started");
  assert.equal(newStatus.participantId, "dm-blue-fulda-new");
  // 新 DM 可按席位读取历史信件，但旧任个人记忆不可见。
  assert.equal(service.communicationInbox(newBlue, { status: "all" }).seat, "blue:fulda");
  assert.deepEqual(service.getDecisionMemory(newBlue).facts, []);
  assert.equal(
    JSON.stringify(env.sink.records).includes("研判备忘正文不应写入运行日志"),
    false,
  );
});

test("个人工作记忆持久化且换任后隔离，日志不含记忆正文", () => {
  const env = setupRuntime("dm-agent-memory");
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-memory", reconRules: RECON_RULES });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const updated = service.updateDecisionMemory(dmBlue, {
    operationId: "memory-update-1",
    seat: "blue:fulda",
    facts: ["敌方装甲营在富尔达东侧"],
    decisions: ["本轮不主动侦察"],
    commitments: ["与总部保持联络"],
    openItems: ["下一轮核对北德方向"],
  });
  assert.equal(updated.version, 1);
  assert.equal(updated.counts.openItems, 1);
  const appended = service.updateDecisionMemory(dmBlue, {
    operationId: "memory-update-2",
    seat: "blue:fulda",
    expectedVersion: 1,
    add: { openItems: ["补充未办事项"] },
  });
  assert.equal(appended.version, 2);
  assert.equal(appended.openItems.length, 2);
  assert.throws(
    () =>
      service.updateDecisionMemory(dmBlue, {
        operationId: "memory-stale",
        seat: "blue:fulda",
        expectedVersion: 99,
        facts: ["过期更新"],
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "VERSION_CONFLICT",
  );
  service = env.restart();
  const dmBlue2 = service.authenticate(env.tokens["blue:fulda"]!);
  const memory = service.getDecisionMemory(dmBlue2);
  assert.deepEqual(memory.facts, ["敌方装甲营在富尔达东侧"]);
  assert.deepEqual(memory.commitments, ["与总部保持联络"]);
  const context = service.getWorkContext(dmBlue2);
  assert.equal(context.todos.some((todo) => todo.kind === "open_item" && todo.summary.includes("北德方向")), true);
  const brief = service.getSeatBriefing(dmBlue2);
  assert.equal(brief.memory.openItems.includes("下一轮核对北德方向"), true);

  // 换任后新任职拥有自己的记忆，不继承旧任个人判断。
  const replacement = service.assignParticipant(service.authenticate(TOKENS.host), {
    operationId: "replace-memory-dm",
    participantId: "dm-blue-fulda-new",
    displayName: "新任",
    kind: "human",
    role: "dm",
    seat: "blue:fulda",
    credential: "replacement-memory-token",
  });
  assert.ok(replacement.credential);
  const newDm = service.authenticate(replacement.credential!);
  const empty = service.getDecisionMemory(newDm);
  assert.equal(empty.version, 0);
  assert.deepEqual(empty.facts, []);
  assert.equal(JSON.stringify(env.sink.records).includes("敌方装甲营在富尔达东侧"), false);
});
