import test from "node:test";
import assert from "node:assert/strict";
import { intelligenceQuery } from "../src/intelligence/index.js";
import { projectReconReceipts, runReconnaissance } from "../src/reconnaissance/index.js";
import { baseState, freezeFor, referee } from "./recon-helpers.js";

test("侦察生成分方报告与反向报告，席位可获知时间不同且不泄露私有链接", () => {
  const state = baseState();
  const frozen = freezeFor(state, [
    {
      seat: "red:fulda",
      id: "observe-red",
      area: { kind: "point", point: { lon: 9.64, lat: 50.56 } },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1, returnRequired: false },
      feedbackScope: ["red:fulda", "red:hq"],
    },
  ]);
  const result = runReconnaissance(
    state,
    frozen,
    referee([
      {
        requestId: "observe-red",
        status: "completed",
        coverage: [{ kind: "point", point: { lon: 9.64, lat: 50.56 } }],
        executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 1 }],
        observations: [
          {
            observationId: "obs-blue",
            outcome: "identified",
            observedAtHour: 0.5,
            intelUnitId: "intel-blue-11",
            reportId: "rpt-blue-11",
            description: "识别蓝方装骑团",
            estimatedPosition: { lon: 9.64, lat: 50.56, errorRadiusKm: 1 },
            suspectedArm: "cavalry",
            size: "regiment",
            designation: "11 ACR",
            targetUnitIds: ["blue-11acr"],
            privateNote: "PRIVATE_RECON_TRUTH",
            recipients: [
              { seat: "red:fulda", availableAtHour: 0.5 },
              { seat: "red:hq", availableAtHour: 0.8 },
            ],
          },
        ],
        reverseObservations: [
          {
            observationId: "reverse-blue",
            outcome: "detected",
            observedAtHour: 0.6,
            intelUnitId: "intel-red-1",
            description: "发现红方侦察分队",
            estimatedPosition: { lon: 9.93, lat: 50.58, errorRadiusKm: 2 },
            targetUnitIds: ["red-1st-armor"],
            recipients: [{ seat: "blue:fulda", availableAtHour: 0.9 }],
          },
        ],
      },
    ]),
  );
  const redFulda = intelligenceQuery(result.stateAfter, {
    side: "red",
    seat: "red:fulda",
    atHour: 1,
  });
  assert.equal(redFulda.reports.length, 1);
  assert.equal(redFulda.units[0]?.designation, "11 ACR");
  assert.equal(redFulda.units[0]?.id, "intel-blue-11");
  assert.equal(
    JSON.stringify(redFulda).includes("PRIVATE_RECON_TRUTH"),
    false,
  );
  assert.equal(JSON.stringify(redFulda).includes("blue-11acr"), false);
  const redHqBefore = intelligenceQuery(result.stateAfter, {
    side: "red",
    seat: "red:hq",
    atHour: 0.7,
  });
  assert.equal(redHqBefore.reports.length, 0);
  const redHqAfter = intelligenceQuery(result.stateAfter, {
    side: "red",
    seat: "red:hq",
    atHour: 0.8,
  });
  assert.equal(redHqAfter.reports.length, 1);
  const blue = intelligenceQuery(result.stateAfter, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 1,
  });
  assert.equal(blue.reports.length, 1);
  assert.equal(blue.reports[0]?.source.type, "reverse");
  assert.equal(blue.units[0]?.id, "intel-red-1");
  const redDoesNotSeeReverse = intelligenceQuery(result.stateAfter, {
    side: "red",
    seat: "red:fulda",
    atHour: 1,
  });
  assert.equal(redDoesNotSeeReverse.reports.some((report) => report.source.type === "reverse"), false);
  assert.equal(result.deliveries.some((delivery) => delivery.seat === "red:fulda"), true);
  assert.equal(result.deliveries.some((delivery) => delivery.seat === "blue:fulda"), true);
  const receipt = projectReconReceipts(result, "red:fulda");
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0]?.observations.length, 1);
  assert.equal(receipt[0]?.observations[0]?.outcome, "identified");
  const receiptText = JSON.stringify(receipt);
  assert.equal(receiptText.includes("PRIVATE_RECON_TRUTH"), false);
  assert.equal(receiptText.includes("blue-11acr"), false);
  assert.equal(receiptText.includes("reverse-blue"), false);
});

