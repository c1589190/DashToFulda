import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import { loadPublishedRecon } from "../src/storage/recon-store.js";
import { loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { RuntimeError } from "../src/runtime/errors.js";
import { freezeOrders, type OrderCandidate, type OrderConfirmation } from "../src/orders/index.js";
import { RECON_RULES, allNoneReconReferee, seatToken, setupRuntime, TOKENS } from "./runtime-helpers.js";

test("两次收单：全席侦察冻结发布、正式命令冻结与发布版本绑定", () => {
  const env = setupRuntime("dm-gm-intake");
  let service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const ga = service.authenticate(TOKENS.ga);
  service.grantDelegation(host, {
    operationId: "delegate-ga-all",
    delegateParticipantId: "ga-1",
    seats: [...SEAT_IDS],
  });
  service.openRound(host, {
    operationId: "open-h0",
    reconRules: RECON_RULES,
    reconDeadlineHour: 1,
  });

  // 缺席位时不能冻结侦察。
  const first = service.actionRecord(ga, {
    operationId: "recon-record-red-fulda",
    stage: "recon",
    seat: "red:fulda",
    candidate: { id: "none-red-fulda", kind: "none" },
  });
  service.actionConfirm(service.authenticate(env.tokens["red:fulda"]!), {
    operationId: "recon-confirm-red-fulda",
    intakeId: first.intakeId,
    expectedVersion: 1,
    candidateVersion: 1,
    contentDigest: first.contentDigest,
  });
  assert.throws(
    () => service.freezeRecon(host, { operationId: "freeze-incomplete" }),
    (error: unknown) =>
      error instanceof RuntimeError && error.code === "MISSING_SEAT_DECISION",
  );

  // 补齐全席（含明确不侦察），GA 代录、各席 DM 分别确认。
  for (const seat of SEAT_IDS) {
    if (seat === "red:fulda") continue;
    const token = env.tokens[seat]!;
    const recorded = service.actionRecord(ga, {
      operationId: `recon-record-${seat}`,
      stage: "recon",
      seat,
      candidate: { id: `none-${seat}`, kind: "none" },
    });
    service.actionConfirm(service.authenticate(token), {
      operationId: `recon-confirm-${seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
      candidateVersion: recorded.version,
      contentDigest: recorded.contentDigest,
    });
  }
  const beforeFreeze = service.getRoundStatus(host);
  const frozenRecon = service.freezeRecon(host, {
    operationId: "freeze-recon",
    expectedVersion: beforeFreeze.version ?? undefined,
  });
  assert.equal(frozenRecon.phase, "recon_frozen");
  assert.equal(typeof frozenRecon.frozenDigest, "string");

  const beforePublish = service.getRoundStatus(host);
  const published = service.publishRecon(host, {
    operationId: "publish-recon",
    expectedVersion: beforePublish.version ?? undefined,
    referee: allNoneReconReferee(0),
  });
  assert.equal(published.phase, "orders_intake");
  assert.equal(published.status, "published");
  const reconNode = loadPublishedRecon(env.saveDir, 0);
  assert.ok(reconNode);
  assert.equal(reconNode.publication.signature.digest, published.publicationDigest);
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, 0);

  // 重启后仍在正式命令收单，侦察结果保留。
  service = env.restart();
  const host2 = service.authenticate(TOKENS.host);
  const ga2 = service.authenticate(TOKENS.ga);
  const context = service.getWorkContext(host2);
  assert.equal(context.round?.phase, "orders_intake");
  assert.equal(context.round?.reconPublication?.digest, published.publicationDigest);
  const replay = service.publishRecon(host2, {
    operationId: "publish-recon",
    expectedVersion: beforePublish.version ?? undefined,
    referee: allNoneReconReferee(0),
  });
  assert.deepEqual(replay, published);

  // 正式命令收单：读取剧本合成命令，经代录、确认与冻结绑定侦察摘要。
  const round0 = env.scenario.rounds[0]!;
  for (const submission of round0.orderSubmissions) {
    const recorded = service.actionRecord(ga2, {
      operationId: `order-record-${submission.seat}`,
      stage: "orders",
      seat: submission.seat,
      candidate: {
        id: submission.id,
        kind: submission.kind,
        units: submission.units,
        ...(submission.publicIntent ? { publicIntent: submission.publicIntent } : {}),
        ...(submission.text !== undefined ? { text: submission.text } : {}),
        ...(submission.actions ? { actions: submission.actions } : {}),
      },
    });
    assert.equal(recorded.status, "awaiting_confirmation");
    const confirmed = service.actionConfirm(service.authenticate(env.tokens[submission.seat]!), {
      operationId: `order-confirm-${submission.seat}`,
      intakeId: recorded.intakeId,
      expectedVersion: 1,
      candidateVersion: 1,
      contentDigest: recorded.contentDigest,
    });
    assert.equal(confirmed.status, "confirmed");
  }
  const beforeOrdersFreeze = service.getRoundStatus(host2);
  const frozenOrders = service.freezeOrders(host2, {
    operationId: "freeze-orders",
    expectedVersion: beforeOrdersFreeze.version ?? undefined,
  });
  assert.equal(frozenOrders.phase, "orders_frozen");
  assert.equal(frozenOrders.reconDigest, published.publicationDigest);
  const contextAfter = service.getWorkContext(host2);
  assert.equal(contextAfter.round?.phase, "orders_frozen");
  assert.equal(
    contextAfter.seats.every((seat) => seat.confirmed >= 2),
    true,
  );
  // 冻结后行动不能再改。
  assert.throws(
    () =>
      service.actionRecord(ga2, {
        operationId: "order-after-freeze",
        stage: "orders",
        seat: "red:fulda",
        intakeId: "orders-red-fulda-1",
        expectedVersion: 1,
        candidate: { id: "r0-red-fulda", kind: "hold", units: [] },
      }),
    (error: unknown) => error instanceof RuntimeError,
  );
  assert.equal(readFileSync(join(env.saveDir, "current.json"), "utf8").includes('"hour": 0'), true);
});

test('直询绑定 DM 任职，无 GA 仍可答复，重新委托后也不披露', () => {
  const env = setupRuntime('direct-inquiry');
  const s = env.getService(), host = s.authenticate(TOKENS.host), gm = s.authenticate(TOKENS.gm);
  const seat = 'blue:fulda', dm = s.authenticate(seatToken(seat));
  s.openRound(host,{operationId:'open',reconRules:RECON_RULES});
  const {inquiryId} = s.recordInquiry(dm,{operationId:'ask',target:'gm',seat,text:'direct-only'});
  assert.equal(s.getWorkContext(gm).inquiries?.[0]?.text,'direct-only');
  s.recordResponse(gm,{operationId:'draft',inquiryId,text:'answer-only'});
  assert.deepEqual(s.getWorkContext(dm).responses,[]);
  s.grantDelegation(host,{operationId:'grant',delegateParticipantId:'ga-1',seats:[seat]});
  const ga = s.authenticate(TOKENS.ga);
  assert.throws(()=>s.deliverResponse(ga,{operationId:'bad',inquiryId}));
  s.deliverResponse(gm,{operationId:'deliver',inquiryId});
  assert.equal(s.getWorkContext(dm).responses?.[0]?.text,'answer-only');
  for(const p of [ga,s.authenticate(seatToken('red:fulda'))]) {
    const c = s.getWorkContext(p);
    assert.equal(c.counts.inquiries,0);
    assert.deepEqual(c.responses,[]);
    assert.ok(!JSON.stringify(c).includes(inquiryId));
  }
});

test("答疑、情报披露与授权核对", () => {
  const env = setupRuntime("dm-gm-inquiry", { withIntel: true });
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  const ga = service.authenticate(TOKENS.ga);
  service.grantDelegation(host, {
    operationId: "delegate-ga-blue",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda"],
  });
  service.openRound(host, { operationId: "open-inquiry", reconRules: RECON_RULES });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmBlueHq = service.authenticate(env.tokens["blue:hq"]!);

  // 玩家只能查询本席与时点可见情报；GA 只能查委托席位。
  const blueQuery = service.queryIntelligence(dmBlue, { seat: "blue:fulda", atHour: 0 });
  assert.ok(blueQuery.reports.length > 0);
  const firstReport = blueQuery.reports[0]!;
  assert.equal(typeof firstReport.id, "string");
  assert.equal(firstReport.deliveredAtHour !== null, true);
  assert.throws(
    () => service.queryIntelligence(dmBlue, { seat: "red:fulda", atHour: 0 }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );
  assert.throws(
    () => service.queryIntelligence(ga, { seat: "blue:hq", atHour: 0 }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );

  const inquiry = service.recordInquiry(dmBlue, {
    operationId: "inquiry-1",
    seat: "blue:fulda",
    atHour: 0,
    text: "PRIVATE_INQUIRY_TEXT 富尔达东侧敌军规模？",
  });
  assert.equal(inquiry.status, "open");

  // 答复草稿不得引用该席位不可知的报告。
  const hqReport = service
    .queryIntelligence(dmBlueHq, { seat: "blue:hq", atHour: 0 })
    .reports.find((report) => report.reportId === "BL-021-0")!;
  assert.ok(hqReport);
  assert.throws(
    () =>
      service.recordResponse(ga, {
        operationId: "response-wrong-seat-report",
        inquiryId: inquiry.inquiryId,
        text: "越权引用",
        citedReportVersions: [hqReport.id],
        atHour: 0,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "REPORT_NOT_VISIBLE",
  );
  const draft = service.recordResponse(ga, {
    operationId: "response-draft",
    inquiryId: inquiry.inquiryId,
    text: "根据本方报告，东侧仅见低可信度迹象。",
    citedReportVersions: [firstReport.id],
    atHour: 0,
  });
  assert.equal(draft.status, "draft");
  assert.equal(draft.version, 1);

  // 草稿尚未送达，玩家看不到答复正文，也没有披露记录。
  const beforeContext = service.getWorkContext(dmBlue);
  assert.equal(beforeContext.disclosures?.length, 0);
  assert.equal(JSON.stringify(beforeContext.responses).includes("东侧仅见"), false);

  const delivered = service.deliverResponse(ga, {
    operationId: "response-deliver",
    inquiryId: inquiry.inquiryId,
    responseVersion: 1,
    deliveredAtHour: 0,
    channel: "ga-relay",
  });
  assert.equal(delivered.status, "delivered");
  assert.equal(delivered.disclosedReports, 1);
  assert.equal(delivered.recipientParticipantId, "dm-blue-fulda");

  // 送达后记录披露与玩家可见的已送达答复。
  const afterService = env.restart();
  const afterContext = afterService.getWorkContext(afterService.authenticate(env.tokens["blue:fulda"]!));
  assert.equal(afterContext.disclosures?.length, 1);
  assert.equal(JSON.stringify(afterContext.responses).includes("东侧仅见"), true);
  assert.throws(
    () =>
      afterService.deliverResponse(afterService.authenticate(TOKENS.ga), {
        operationId: "response-deliver-again",
        inquiryId: inquiry.inquiryId,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "INQUIRY_ALREADY_DELIVERED",
  );

  // 转交与接收人校验。
  const inquiry2 = afterService.recordInquiry(afterService.authenticate(env.tokens["blue:fulda"]!), {
    operationId: "inquiry-2",
    seat: "blue:fulda",
    text: "需要 GM 裁定",
  });
  const escalation = afterService.escalateInquiry(afterService.authenticate(TOKENS.ga), {
    operationId: "escalate-2",
    inquiryId: inquiry2.inquiryId,
    reason: "规则不明",
  });
  assert.equal(escalation.status, "open");
  const draft2 = afterService.recordResponse(afterService.authenticate(TOKENS.gm), {
    operationId: "response-gm",
    inquiryId: inquiry2.inquiryId,
    text: "GM 答复",
    atHour: 0,
  });
  assert.throws(
    () =>
      afterService.deliverResponse(afterService.authenticate(TOKENS.gm), {
        operationId: "deliver-wrong-recipient",
        inquiryId: inquiry2.inquiryId,
        responseVersion: draft2.version,
        recipientParticipantId: "dm-blue-hq",
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "UNAUTHORIZED_RECIPIENT",
  );
  // 日志不包含询问或答复正文。
  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes("PRIVATE_INQUIRY_TEXT"), false);
  assert.equal(logText.includes("东侧仅见"), false);
});

test("冻结校验确认与版本/摘要绑定", () => {
  const env = setupRuntime("dm-gm-stale-confirm");
  const scenario = env.scenario;
  const state = structuredClone(scenario.openingState);
  const candidate: OrderCandidate = {
    id: "c1",
    campaignId: state.campaignId,
    turn: 0,
    seat: "red:fulda",
    kind: "hold",
    units: [],
    version: 2,
    preparedBy: { id: "ga-1", role: "ga", seat: "red:fulda" },
  };
  const confirmation: OrderConfirmation = {
    candidateId: "c1",
    confirmedBy: { id: "dm-red-fulda", role: "dm", seat: "red:fulda" },
    decision: "confirm",
    candidateVersion: 1,
    contentDigest: "stale",
  };
  assert.throws(
    () =>
      freezeOrders({
        campaignId: state.campaignId,
        turn: 0,
        candidates: [candidate],
        confirmations: [confirmation],
        tree: state.formations,
        assignments: state.commandAssignments,
      }),
    (error: unknown) => (error as { code?: string }).code === "STALE_CONFIRMATION",
  );
  void join;
});
