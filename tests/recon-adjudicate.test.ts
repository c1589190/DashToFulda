import test from "node:test";
import assert from "node:assert/strict";
import { intelligenceQuery } from "../src/intelligence/index.js";
import { runReconnaissance } from "../src/reconnaissance/index.js";
import { digestOf } from "../src/storage/digest.js";
import { baseState, freezeFor, referee } from "./recon-helpers.js";

test("侦察裁定区分部分完成、完成无发现与未执行，并分开记录反向观察", () => {
  const state = baseState();
  const frozen = freezeFor(state, [
    {
      seat: "red:fulda",
      id: "partial-red",
      area: { kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 4 },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
      feedbackScope: ["red:fulda", "red:hq"],
    },
    {
      seat: "red:northag",
      id: "not-executed-red",
      area: { kind: "point", point: { lon: 11.04, lat: 52.31 } },
      method: "ground-recon",
      force: { unitIds: ["red-northag-regiment"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
    },
    {
      seat: "blue:fulda",
      id: "completed-blue",
      area: { kind: "point", point: { lon: 9.64, lat: 50.56 } },
      method: "ground-recon",
      force: { unitIds: ["blue-11acr"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
    },
  ]);
  const beforeOpening = digestOf(state);
  const result = runReconnaissance(
    state,
    frozen,
    referee([
      {
        requestId: "partial-red",
        status: "partial",
        reason: "只能到达河近岸桥头",
        coverage: [{ kind: "circle", center: { lon: 9.93, lat: 50.58 }, radiusKm: 1.5 }],
        executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 1 }],
        observations: [{ observationId: "missed-covered", outcome: "missed", observedAtHour: 0.5 }],
      },
      {
        requestId: "not-executed-red",
        status: "not-executed",
        reason: "无法到达",
      },
      {
        requestId: "completed-blue",
        status: "completed",
        coverage: [{ kind: "point", point: { lon: 9.64, lat: 50.56 } }],
        executions: [{ unitIds: ["blue-11acr"], startHour: 0, endHour: 1 }],
        observations: [{ observationId: "missed-full", outcome: "missed", observedAtHour: 0.5 }],
      },
    ]),
  );
  assert.equal(digestOf(state), beforeOpening);
  assert.equal(result.stateAfter.hour, 0);
  const partial = result.tasks.find((task) => task.taskId === "partial-red")!;
  assert.equal(partial.status, "partial");
  assert.equal(partial.coveredFraction > 0 && partial.coveredFraction < 1, true);
  assert.equal(partial.uncovered, true);
  assert.equal(partial.negativeFinding, true);
  assert.equal(partial.observations[0]?.outcome, "missed");
  const impossible = result.tasks.find((task) => task.taskId === "not-executed-red")!;
  assert.equal(impossible.status, "not-executed");
  assert.equal(impossible.negativeFinding, false);
  assert.equal(impossible.uncovered, true);
  const complete = result.tasks.find((task) => task.taskId === "completed-blue")!;
  assert.equal(complete.status, "completed");
  assert.equal(complete.coveredFraction, 1);
  assert.equal(complete.uncovered, false);
  assert.equal(complete.negativeFinding, true);
  assert.equal(result.stateAfter.intelligence?.reports.length, 0);
});


test("无主动侦察任务时仍保留常态观察与分方交付", () => {
  const state = baseState();
  const frozen = freezeFor(state, []);
  const result = runReconnaissance(
    state,
    frozen,
    referee([], {
      naturalObservations: [
        {
          side: "blue",
          observedBySeat: "blue:northag",
          observationId: "natural-blue",
          outcome: "detected",
          observedAtHour: 0.5,
          intelUnitId: "intel-natural-red",
          reportId: "natural-red-report",
          description: "常态观察发现红方活动迹象",
          estimatedPosition: { lon: 9.9, lat: 50.55, errorRadiusKm: 3 },
          recipients: [{ seat: "blue:northag", availableAtHour: 0.5 }],
        },
      ],
    }),
  );
  assert.equal(result.tasks.length, 0);
  assert.equal(result.naturalObservations.length, 1);
  assert.equal(result.naturalObservations[0]?.reportVersionId, "natural-red-report@v1");
  assert.equal(result.deliveries.length, 1);
  const northag = intelligenceQuery(result.stateAfter, {
    side: "blue",
    seat: "blue:northag",
    atHour: 1,
  });
  assert.equal(northag.reports.length, 1);
  assert.equal(northag.units.length, 1);
  const fulda = intelligenceQuery(result.stateAfter, {
    side: "blue",
    seat: "blue:fulda",
    atHour: 1,
  });
  assert.equal(fulda.reports.length, 0);
});
