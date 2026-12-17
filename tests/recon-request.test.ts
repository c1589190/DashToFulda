import test from "node:test";
import assert from "node:assert/strict";
import { addReport } from "../src/intelligence/index.js";
import {
  checkReconFeasibility,
  confirmReconCandidate,
  prepareReconCandidate,
  freezeReconOrders,
  ReconError,
} from "../src/reconnaissance/index.js";
import { freezeFor, baseState, dm, ga, RULES } from "./recon-helpers.js";

test("侦察请求解析、权限、情报引用与事前可行性不读取隐藏敌情", () => {
  const state = baseState();
  const resolved = prepareReconCandidate(
    state,
    {
      campaignId: state.campaignId,
      turn: 0,
      seat: "red:fulda",
      id: "r-place",
      purpose: "查看桥头",
      locationText: "桥头",
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      priority: 1,
      constraints: { startHour: 0, endHour: 1 },
    },
    dm("red:fulda"),
    RULES,
  );
  assert.equal(resolved.area?.kind, "circle");
  assert.equal(resolved.area?.kind === "circle" ? resolved.area.center.lon : 0, 9.7);
  assert.equal(resolved.feedbackScope[0], "red:fulda");

  assert.throws(
    () =>
      prepareReconCandidate(
        state,
        {
          campaignId: state.campaignId,
          turn: 0,
          seat: "red:fulda",
          locationText: "不存在的地点",
          method: "ground-recon",
          force: { unitIds: ["red-1st-armor"] },
        },
        dm("red:fulda"),
        RULES,
      ),
    (error: unknown) => error instanceof ReconError && error.code === "UNKNOWN_LOCATION",
  );
  assert.throws(
    () =>
      prepareReconCandidate(
        state,
        {
          campaignId: state.campaignId,
          turn: 0,
          seat: "red:fulda",
          area: { kind: "point", point: { lon: 9.9, lat: 50.5 } },
          method: "ground-recon",
          force: { unitIds: ["blue-11acr"] },
        },
        dm("red:fulda"),
        RULES,
      ),
    (error: unknown) => error instanceof ReconError && error.code === "ORDER_UNAUTHORIZED",
  );
  const gaPrepared = prepareReconCandidate(
    state,
    {
      campaignId: state.campaignId,
      turn: 0,
      seat: "red:fulda",
      id: "r-ga",
      kind: "none",
    },
    ga("red:fulda"),
    RULES,
  );
  assert.throws(
    () =>
      confirmReconCandidate(gaPrepared, {
        candidateId: "r-ga",
        confirmedBy: ga("red:fulda"),
        decision: "confirm",
      }),
    (error: unknown) => error instanceof ReconError && error.code === "GA_CANNOT_CONFIRM",
  );

  const withIntel = addReport(state, {
    side: "red",
    reportId: "r-intel-report",
    intelUnitId: "r-intel-unit",
    observedAtHour: 0,
    description: "蓝方单位估计位置",
    estimatedPosition: { lon: 9.64, lat: 50.56, errorRadiusKm: 2 },
    recipients: [{ seat: "red:fulda", availableAtHour: 0 }],
    linkKind: "true",
    targetUnitIds: ["blue-11acr"],
  }).state;
  const byRef = prepareReconCandidate(
    withIntel,
    {
      campaignId: withIntel.campaignId,
      turn: 0,
      seat: "red:fulda",
      id: "r-ref",
      area: { kind: "intel-ref", intelUnitId: "r-intel-unit" },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      constraints: { startHour: 0, endHour: 1 },
    },
    dm("red:fulda"),
    RULES,
  );
  assert.equal(byRef.area?.kind, "circle");
  assert.equal(byRef.intelReference?.intelUnitId, "r-intel-unit");
  assert.throws(
    () =>
      prepareReconCandidate(
        withIntel,
        {
          campaignId: withIntel.campaignId,
          turn: 0,
          seat: "blue:fulda",
          area: { kind: "intel-ref", intelUnitId: "r-intel-unit" },
          method: "ground-recon",
          force: { unitIds: ["blue-11acr"] },
        },
        dm("blue:fulda"),
        RULES,
      ),
    (error: unknown) => error instanceof ReconError && error.code === "CLARIFICATION_REQUIRED",
  );

  const near = prepareReconCandidate(
    withIntel,
    {
      campaignId: withIntel.campaignId,
      turn: 0,
      seat: "red:fulda",
      area: { kind: "point", point: { lon: 9.95, lat: 50.58 } },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      constraints: { startHour: 0, endHour: 1, speedKmPerHour: 40, returnRequired: true },
    },
    dm("red:fulda"),
    RULES,
  );
  const feasibility = checkReconFeasibility(withIntel, near, RULES);
  assert.equal(feasibility.status, "feasible");
  assert.equal(feasibility.reachable, true);
  const movedEnemy = structuredClone(withIntel);
  movedEnemy.units["blue-3ad"]!.location = { lon: 14, lat: 54 };
  movedEnemy.units["blue-11acr"]!.location = { lon: 14, lat: 54 };
  assert.deepEqual(checkReconFeasibility(movedEnemy, near, RULES), feasibility);

  const far = prepareReconCandidate(
    withIntel,
    {
      campaignId: withIntel.campaignId,
      turn: 0,
      seat: "red:fulda",
      area: { kind: "point", point: { lon: 11, lat: 51 } },
      method: "ground-recon",
      force: { unitIds: ["red-1st-armor"] },
      constraints: { startHour: 0, endHour: 1, speedKmPerHour: 40, returnRequired: true },
    },
    dm("red:fulda"),
    RULES,
  );
  assert.equal(checkReconFeasibility(withIntel, far, RULES).status, "infeasible");
});


test("待批支援未获批不占资源，获批后与同席事项冲突且越权批准被拒", () => {
  const state = baseState();
  const item = {
    id: "support-pending-approval",
    seat: "red:northag" as const,
    purpose: "申请支援",
    area: { kind: "circle" as const, center: { lon: 9.7, lat: 50.55 }, radiusKm: 2 },
    method: "ground-recon" as const,
    force: { unitIds: ["red-1st-armor"], supportFromSeat: "red:fulda" as const },
    priority: 1,
    constraints: { startHour: 0, endHour: 1 },
  };
  const own = {
    id: "own-task",
    seat: "red:fulda" as const,
    purpose: "查桥头",
    area: { kind: "circle" as const, center: { lon: 9.7, lat: 50.55 }, radiusKm: 2 },
    method: "ground-recon" as const,
    force: { unitIds: ["red-1st-armor"] },
    priority: 1,
    constraints: { startHour: 0, endHour: 1 },
  };
  assert.throws(
    () =>
      freezeFor(state, [own, item], {
        approvals: [
          { requestId: item.id, approvedBy: dm("red:northag") },
        ],
      }),
    (error: unknown) => error instanceof ReconError && error.code === "ORDER_UNAUTHORIZED",
  );
  assert.throws(
    () =>
      freezeFor(state, [own, item], {
        approvals: [{ requestId: item.id, approvedBy: dm("red:fulda") }],
      }),
    (error: unknown) => error instanceof ReconError && error.code === "RESOURCE_CONFLICT",
  );
});

test("侦察冻结累计核对各事项架次份额不超过可用资源", () => {
  const state = baseState();
  assert.throws(
    () =>
      freezeFor(
        state,
        [
          {
            id: "air-one",
            seat: "red:fulda",
            purpose: "航空侦察一",
            area: { kind: "point", point: { lon: 9.9, lat: 50.5 } },
            method: "air-recon",
            force: {
              unitIds: ["red-1st-armor"],
              air: [{ shareId: "air-one-share", baseId: "red-werra-ab", sorties: 20 }],
            },
            priority: 1,
            constraints: { startHour: 0, endHour: 1 },
          },
          {
            id: "air-two",
            seat: "red:fulda",
            purpose: "航空侦察二",
            area: { kind: "point", point: { lon: 9.8, lat: 50.5 } },
            method: "air-recon",
            force: {
              unitIds: ["red-2nd-mech"],
              air: [{ shareId: "air-two-share", baseId: "red-werra-ab", sorties: 20 }],
            },
            priority: 1,
            constraints: { startHour: 0, endHour: 1 },
          },
        ],
        { availableSorties: { red: 30, blue: 40 } },
      ),
    (error: unknown) => error instanceof ReconError && error.code === "SORTIE_CAPACITY_EXCEEDED",
  );
});
