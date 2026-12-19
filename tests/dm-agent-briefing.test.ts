import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_SEATS as SEAT_IDS } from './fixture-scenario.js';
import { RuntimeError } from "../src/runtime/errors.js";
import { loadPublishedCampaign } from "../src/storage/campaign-store.js";
import { setupRuntime, RECON_RULES, TOKENS } from "./runtime-helpers.js";

test("席位简报按任职过滤，H+0 独立可用且只含本方可见信息", () => {
  const env = setupRuntime("dm-briefing-h0", { withIntel: true });
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open", reconRules: RECON_RULES, reconDeadlineHour: 1 });
  const blueFulda = service.authenticate(env.tokens["blue:fulda"]!);
  const redFulda = service.authenticate(env.tokens["red:fulda"]!);
  const briefing = service.getSeatBriefing(blueFulda);
  assert.equal(briefing.seat, "blue:fulda");
  assert.equal(briefing.side, "blue");
  assert.equal(briefing.appointment.kind, "human");
  assert.equal(briefing.appointment.appointmentId?.startsWith("appointment-"), true);
  assert.equal(briefing.responsibilities.title.includes("蓝方"), true);
  assert.equal(briefing.responsibilities.duties.length > 0, true);
  assert.equal(briefing.commandableUnits.some((unit) => unit.id === "blue-11acr"), true);
  assert.equal(briefing.commandableUnits.some((unit) => unit.id === "blue-3ad"), true);
  assert.equal(briefing.commandableUnits.some((unit) => unit.id.startsWith("red-")), false);
  assert.equal(briefing.airbases.every((base) => base.side === "blue"), true);
  assert.equal(
    briefing.intelligence.reports.some((report) => report.reportId === "BL-017-0"),
    true,
  );
  assert.equal(
    briefing.intelligence.reports.some((report) => report.reportId === "RD-003-0"),
    false,
  );
  assert.equal(briefing.previousRound, null);
  assert.equal(briefing.reconnaissance.published, false);
  assert.equal(JSON.stringify(briefing).includes("red-2nd-mech"), false);

  const redBriefing = service.getSeatBriefing(redFulda);
  assert.equal(redBriefing.side, "red");
  assert.equal(redBriefing.commandableUnits.some((unit) => unit.id === "red-1st-armor"), true);
  assert.equal(JSON.stringify(redBriefing).includes("BL-017"), false);
  // DM 不能读取其他席位简报；主推可指定席位。
  assert.throws(
    () => service.getSeatBriefing(blueFulda, { seat: "blue:hq" }),
    (error: unknown) => error instanceof RuntimeError && error.code === "PERMISSION_DENIED",
  );
  assert.equal(service.getSeatBriefing(host, { seat: "blue:hq" }).seat, "blue:hq");
});

test("侦察发布后情报查询、引用校验与回执读取本轮发布节点", () => {
  const env = setupRuntime("dm-briefing-recon", { withIntel: true });
  const service = env.getService();
  const host = service.authenticate(TOKENS.host);
  service.openRound(host, { operationId: "open-recon", reconRules: RECON_RULES, reconDeadlineHour: 1 });
  const dmBlue = service.authenticate(env.tokens["blue:fulda"]!);
  const dmBlueHq = service.authenticate(env.tokens["blue:hq"]!);
  const dmBlueNorth = service.authenticate(env.tokens["blue:northag"]!);

  const beforeFulda = service.getSeatBriefing(dmBlue);
  const beforeHq = service.getSeatBriefing(dmBlueHq);
  const beforeNorth = service.getSeatBriefing(dmBlueNorth);
  const active = service.actionRecord(dmBlue, {
    operationId: "record-active",
    stage: "recon",
    seat: "blue:fulda",
    candidate: {
      id: "blue-observe-r1",
      kind: "recon",
      purpose: "观察富尔达东侧",
      area: { kind: "point", point: { lon: 9.99, lat: 50.52 } },
      method: "ground-recon",
      force: { unitIds: ["blue-11acr"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1, returnRequired: false },
      feedbackScope: ["blue:fulda"],
    },
  });
  service.actionConfirm(dmBlue, {
    operationId: "confirm-active",
    intakeId: active.intakeId,
    expectedVersion: 1,
    candidateVersion: 1,
    contentDigest: active.contentDigest,
  });
  for (const seat of SEAT_IDS) {
    if (seat === "blue:fulda") continue;
    const dm = service.authenticate(env.tokens[seat]!);
    const record = service.actionRecord(dm, {
      operationId: `none-${seat}`,
      stage: "recon",
      seat,
      candidate: { id: `none-${seat}`, kind: "none" },
    });
    service.actionConfirm(dm, {
      operationId: `confirm-${seat}`,
      intakeId: record.intakeId,
      expectedVersion: 1,
    });
  }
  assert.throws(
    () => service.getReconReceipt(dmBlue),
    (error: unknown) => error instanceof RuntimeError && error.code === "RECON_NOT_PUBLISHED",
  );
  service.freezeRecon(host, { operationId: "freeze-recon" });
  const beforePublishState = readFileSync(join(env.saveDir, "current.json"), "utf8");
  const publication = service.publishRecon(host, {
    operationId: "publish-recon",
    referee: {
      turn: 0,
      targetTurn: 4,
      synthetic: true,
      deadlineHour: 1,
      decisionEffectiveHour: 1,
      rules: RECON_RULES,
      tasks: [
        {
          requestId: "blue-observe-r1",
          status: "completed",
          coverage: [{ kind: "point", point: { lon: 9.99, lat: 50.52 } }],
          executions: [{ unitIds: ["blue-11acr"], startHour: 0, endHour: 1 }],
          observations: [
            {
              observationId: "obs-new-r1",
              outcome: "identified",
              observedAtHour: 0.5,
              availableAtHour: 1,
              intelUnitId: "NEW-BL-1",
              reportId: "NEW-BL-R1",
              description: "发现红方机步营活动迹象",
              estimatedPosition: { lon: 9.98, lat: 50.5, errorRadiusKm: 2 },
              confidence: "high",
              targetUnitIds: ["red-2nd-mech"],
              privateNote: "PRIVATE_RECON_RELATION_NOT_LEAK",
              recipients: [{ seat: "blue:fulda", availableAtHour: 1 }],
            },
          ],
        },
      ],
    },
  });
  assert.equal(publication.phase, "orders_intake");
  assert.equal(readFileSync(join(env.saveDir, "current.json"), "utf8"), beforePublishState);
  assert.equal(loadPublishedCampaign(env.saveDir, { log: false }).state.hour, 0);

  // 情报查询读取本轮发布节点，且只向获报席位披露。
  const fuldaIntel = service.queryIntelligence(dmBlue, { seat: "blue:fulda", atHour: 1 });
  const newReport = fuldaIntel.reports.find((item) => item.reportId === "NEW-BL-R1");
  assert.ok(newReport);
  assert.equal(fuldaIntel.units.some((unit) => unit.id === "NEW-BL-1"), true);
  const hqIntel = service.queryIntelligence(dmBlueHq, { seat: "blue:hq", atHour: 1 });
  assert.equal(hqIntel.reports.some((item) => item.reportId === "NEW-BL-R1"), false);
  const northIntel = service.queryIntelligence(dmBlueNorth, { seat: "blue:northag", atHour: 1 });
  assert.equal(northIntel.reports.some((item) => item.reportId === "NEW-BL-R1"), false);

  // 一份新报告只改变获报席位简报的情报部分。
  const afterFulda = service.getSeatBriefing(dmBlue);
  const afterHq = service.getSeatBriefing(dmBlueHq);
  const afterNorth = service.getSeatBriefing(dmBlueNorth);
  assert.equal(afterFulda.intelligence.reports.some((item) => item.reportId === "NEW-BL-R1"), true);
  assert.equal(beforeFulda.intelligence.reports.some((item) => item.reportId === "NEW-BL-R1"), false);
  assert.equal(afterHq.intelligence.reports.some((item) => item.reportId === "NEW-BL-R1"), false);
  assert.equal(afterNorth.intelligence.reports.some((item) => item.reportId === "NEW-BL-R1"), false);
  assert.deepEqual(
    afterHq.intelligence.reports.map((item) => item.id),
    beforeHq.intelligence.reports.map((item) => item.id),
  );
  assert.deepEqual(
    afterNorth.intelligence.reports.map((item) => item.id),
    beforeNorth.intelligence.reports.map((item) => item.id),
  );

  // 回执按席位返回报告、任务与资源消耗，不泄露敌方或私有对应关系。
  const receipt = service.getReconReceipt(dmBlue);
  assert.equal(receipt.seat, "blue:fulda");
  assert.equal(receipt.reports.some((item) => item.reportId === "NEW-BL-R1"), true);
  assert.equal(receipt.tasks.length, 1);
  assert.equal(receipt.resources.ownTotalMinutes > 0, true);
  assert.equal(receipt.clockUnchanged, true);
  const receiptText = JSON.stringify(receipt);
  assert.equal(receiptText.includes("red-2nd-mech"), false);
  assert.equal(receiptText.includes("PRIVATE_RECON_RELATION_NOT_LEAK"), false);
  const hqReceipt = service.getReconReceipt(dmBlueHq);
  assert.equal(hqReceipt.reports.some((item) => item.reportId === "NEW-BL-R1"), false);
  assert.equal(hqReceipt.tasks.length, 0);

  // 答复引用校验同样读取发布节点：获报席位可引用，未获报席位被拒绝。
  const inquiry = service.recordInquiry(dmBlue, {
    operationId: "inquiry-blue-fulda",
    seat: "blue:fulda",
    atHour: 1,
    text: "新报告的判断？",
  });
  const draft = service.recordResponse(host, {
    operationId: "response-cite-new",
    inquiryId: inquiry.inquiryId,
    text: "可引用本轮新报告。",
    citedReportVersions: [newReport!.id],
    atHour: 1,
  });
  assert.deepEqual(draft.citedReports, [newReport!.id]);
  const hqInquiry = service.recordInquiry(dmBlueHq, {
    operationId: "inquiry-blue-hq",
    seat: "blue:hq",
    atHour: 1,
    text: "总部是否收到同一报告？",
  });
  assert.throws(
    () =>
      service.recordResponse(host, {
        operationId: "response-hq-cite-new",
        inquiryId: hqInquiry.inquiryId,
        text: "越权引用未获报报告。",
        citedReportVersions: [newReport!.id],
        atHour: 1,
      }),
    (error: unknown) => error instanceof RuntimeError && error.code === "REPORT_NOT_VISIBLE",
  );
  assert.equal(
    JSON.stringify(env.sink.records).includes("PRIVATE_RECON_RELATION_NOT_LEAK"),
    false,
  );
});
