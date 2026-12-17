import test from "node:test";
import assert from "node:assert/strict";
import { ReconError, runReconnaissance } from "../src/reconnaissance/index.js";
import { baseState, freezeFor, referee } from "./recon-helpers.js";

test("侦察裁定拒绝状态覆盖矛盾、重复执行资源与超编架次", () => {
  const state = baseState();
  const frozen = freezeFor(state, [
    {
      seat: "red:fulda",
      id: "task-a",
      area: { kind: "circle", center: { lon: 9.7, lat: 50.55 }, radiusKm: 2 },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
    },
    {
      seat: "red:fulda",
      id: "task-b",
      area: { kind: "circle", center: { lon: 9.8, lat: 50.55 }, radiusKm: 2 },
      method: "ground-recon",
      force: { unitIds: ["red-2nd-mech"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
    },
  ]);
  assert.throws(
    () =>
      runReconnaissance(
        state,
        frozen,
        referee([
          {
            requestId: "task-a",
            status: "completed",
            coverage: [{ kind: "circle", center: { lon: 9.7, lat: 50.55 }, radiusKm: 1 }],
            executions: [{ unitIds: ["red-1st-armor"], startHour: 0, endHour: 1 }],
          },
          {
            requestId: "task-b",
            status: "completed",
            coverage: [{ kind: "circle", center: { lon: 9.8, lat: 50.55 }, radiusKm: 2 }],
            executions: [{ unitIds: ["red-2nd-mech"], startHour: 0, endHour: 1 }],
          },
        ]),
      ),
    (error: unknown) => error instanceof ReconError && error.code === "STATUS_COVERAGE_MISMATCH",
  );

  // 两任务冻结时不相交，实际越过授权时段时先拒绝越界。
  const sequential = freezeFor(state, [
    {
      seat: "red:fulda",
      id: "seq-a",
      area: { kind: "circle", center: { lon: 9.7, lat: 50.55 }, radiusKm: 2 },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
    },
    {
      seat: "red:fulda",
      id: "seq-b",
      area: { kind: "circle", center: { lon: 9.8, lat: 50.55 }, radiusKm: 2 },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      priority: 1,
      constraints: { startHour: 1, endHour: 2 },
    },
  ]);
  assert.throws(
    () =>
      runReconnaissance(
        state,
        sequential,
        referee([
          {
            requestId: "seq-a",
            status: "partial",
            coverage: [{ kind: "circle", center: { lon: 9.7, lat: 50.55 }, radiusKm: 1 }],
            executions: [{ unitIds: ["red-1st-armor"], startHour: 0.5, endHour: 1.5 }],
          },
          {
            requestId: "seq-b",
            status: "partial",
            coverage: [{ kind: "circle", center: { lon: 9.8, lat: 50.55 }, radiusKm: 1 }],
            executions: [{ unitIds: ["red-1st-armor"], startHour: 1.2, endHour: 1.8 }],
          },
        ]),
      ),
    (error: unknown) => error instanceof ReconError && error.code === "INVALID_TIME_WINDOW",
  );

  const single = freezeFor(state, [
    {
      seat: "red:fulda",
      id: "overlap",
      method: "ground-recon",
      area: { kind: "point", point: state.units["red-1st-armor"]!.location },
      force: { unitIds: ["red-1st-armor"] },
      constraints: { startHour: 0, endHour: 1 },
    },
  ]);
  assert.throws(
    () =>
      runReconnaissance(
        state,
        single,
        referee([
          {
            requestId: "overlap",
            status: "completed",
            coverage: [{ kind: "point", point: state.units["red-1st-armor"]!.location }],
            executions: [
              { startHour: 0, endHour: 0.7 },
              { startHour: 0.4, endHour: 1 },
            ],
          },
        ]),
      ),
    { code: "RESOURCE_CONFLICT" },
  );
});
