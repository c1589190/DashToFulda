import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadScenario } from "../../src/scenario/loader.js";
import { normalizeReforgerPlan } from "../../src/reforger/normalize.js";
import { attachReforgerPlan, ensureReforgerState } from "../../src/reforger/plan.js";
import { runRound } from "../reforger-helpers.js";
import { mobilizationReferee } from "../mobilization-helpers.js";
import { collectSubtreeNodes } from "../../src/formations/subtree.js";
import { buildMobilizationState } from "../mobilization-helpers.js";
import { makePlan, makeState } from "../reforger-helpers.js";

const SITE_EXPECTATIONS: Array<[string, string, string]> = [
  ["depot-mannheim-spinelli", "Mannheim", "东 1"],
  ["depot-ettlingen-gerszewski", "Ettlingen", "东 3"],
  ["depot-karlsruhe-neureut", "Karlsruhe", "东 3"],
  ["depot-germersheim", "Germersheim", "东 4"],
  ["depot-pirmasens-husterhoeh", "Pirmasens", "西 5"],
  ["depot-miesau", "Miesau", "西 6"],
  ["depot-nahbollenbach", "Idar-Oberstein", "西 7"],
  ["depot-kaiserslautern-rhein-ordnance", "Kaiserslautern", "西 8"],
];

function pointInPolygon(point: [number, number], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

test("2.1 版本化返德者数据：八站史料标注、近似落图、权重与可替换分组/覆盖率", () => {
  const plan = JSON.parse(readFileSync(resolve("assets/scenario/reforger.json"), "utf8"));
  const normalized = normalizeReforgerPlan(plan);
  assert.equal(normalized.schemaVersion, 1);
  assert.equal(normalized.planVersion, "reforger-1980-v1");
  assert.equal(normalized.coverageBasisPoints, 12000);
  assert.equal(normalized.sites.length, 8);
  assert.deepEqual(
    normalized.sites.map((site) => [site.id, site.town, site.region]),
    SITE_EXPECTATIONS,
  );
  assert.equal(normalized.sites.reduce((sum, site) => sum + site.weight, 0), 96);
  assert.equal(normalized.sites.find((site) => site.id === "depot-miesau")?.warehouseCount, 10);
  assert.equal(normalized.sites.find((site) => site.id === "depot-pirmasens-husterhoeh")?.warehouseCount, 14);
  for (const site of normalized.sites) {
    assert.equal(site.locationAccuracy, "approximate");
    assert.equal(site.estimate, true);
    assert.equal(site.era, "1980");
    assert.equal(site.selectable, true);
    assert.ok(site.evidence && typeof site.evidence === "object");
  }
  const germany = JSON.parse(readFileSync(resolve("assets/viewer/germany.json"), "utf8"));
  for (const site of normalized.sites) {
    const point: [number, number] = [site.location.lon, site.location.lat];
    const inside = germany.coordinates.some((polygon: number[][][]) => {
      const outer = pointInPolygon(point, polygon[0]!);
      const hole = polygon.slice(1).some((ring) => pointInPolygon(point, ring));
      return outer && !hole;
    });
    assert.equal(inside, true, site.id);
  }
  // Replace grouping/coverage without code changes.
  const replaced = normalizeReforgerPlan({
    ...plan,
    planVersion: "reforger-alt-v2",
    coverageBasisPoints: 10000,
    groups: [{ ...plan.groups[0], siteIds: plan.sites.slice(0, 5).map((site: { id: string }) => site.id) }],
  });
  assert.equal(replaced.planVersion, "reforger-alt-v2");
  assert.equal(replaced.coverageBasisPoints, 10000);
  assert.equal(replaced.groups[0]?.siteIds.length, 5);
  const doc = readFileSync(resolve("docs/reforger-pomcus.md"), "utf8");
  for (const id of ["NATO-4ID", "NATO-US3CSUP", "NATO-US3ACR", "NATO-US212FA", "NATO-US1CD", "NATO-US5MD"]) {
    assert.match(doc, new RegExp(id));
  }
  assert.match(doc, /120%/);
  assert.match(doc, /Spinelli/);
});

test("2.1/2.2 正式剧本显式加载：人员不变、预置实有零、期初无虚报损失、渠道唯一", () => {
  const scenario = loadScenario(resolve("assets"));
  const state = scenario.openingState;
  assert.equal(state.reforger?.planVersion, "reforger-1980-v1");
  const oldScenario = loadScenario(resolve("tests/fixtures"));
  assert.equal((oldScenario.openingState as { reforger?: unknown }).reforger, undefined);
  const nodes = new Map(state.formations.nodes.map((node) => [node.id, node]));
  const planRecipients = state.reforger!.plan.recipients;
  assert.equal(planRecipients.length, 7);
  const units = ["NATO-4ID", "NATO-US3CSUP", "NATO-US3ACR", "NATO-US212FA", "NATO-US1CD", "NATO-US5MD"];
  for (const unitId of units) {
    assert.equal(state.units[unitId], undefined, unitId);
    const plan = planRecipients.find((item) => item.unitId === unitId)!;
    assert.ok(plan);
    // Every model belongs to exactly one channel and totals match.
    const models = new Set([
      ...Object.keys(plan.target),
      ...Object.keys(plan.channels.carried),
      ...Object.keys(plan.channels.prepositioned),
      ...Object.keys(plan.channels.airlift),
    ]);
    for (const model of models) {
      const channel: "carried" | "prepositioned" | "airlift" | undefined = state.reforger!.plan.modelClassification[model as string];
      assert.ok(channel, `${unitId}/${model}`);
      const counts = {
        carried: plan.channels.carried[model] ?? 0,
        prepositioned: plan.channels.prepositioned[model] ?? 0,
        airlift: plan.channels.airlift[model] ?? 0,
      };
      assert.equal(counts.carried + counts.prepositioned + counts.airlift, plan.target[model] ?? 0);
      assert.equal(counts[channel], plan.target[model] ?? 0);
    }
    // Prepositioned stock is zero in the tree before arrival.
    const subtree = collectSubtreeNodes(state.formations, unitId);
    const directModels = new Map<string, number>();
    for (const node of subtree) {
      for (const [model, quantity] of Object.entries(node.direct.equipment ?? {})) {
        if (quantity.status === "known" || quantity.status === "estimated") {
          directModels.set(model, (directModels.get(model) ?? 0) + (quantity.value ?? 0));
        }
      }
    }
    for (const model of Object.keys(plan.channels.prepositioned)) {
      assert.equal(directModels.get(model) ?? 0, 0, `${unitId}/${model}`);
    }
    for (const [model, expected] of Object.entries(plan.channels.carried)) {
      assert.equal(directModels.get(model) ?? 0, expected, `${unitId}/${model}`);
    }
    for (const [model] of Object.entries(plan.channels.airlift)) {
      assert.equal(directModels.get(model) ?? 0, 0, `${unitId}/${model}`);
    }
    // Personnel unchanged from legacy formation.
    const legacy = JSON.parse(
      readFileSync(resolve(`assets/legacy/units/${unitId}/formation.json`), "utf8"),
    );
    const legacyPersonnel = legacy.nodes.reduce(
      (sum: number, node: { direct?: { personnel?: { status?: string; value?: number } } }) => {
        const q = node.direct?.personnel;
        return sum + (q && (q.status === "known" || q.status === "estimated") ? (q.value ?? 0) : 0);
      },
      0,
    );
    const currentPersonnel = subtree.reduce(
      (sum, node) => {
        const q = node.direct.personnel;
        return sum + (q.status === "known" || q.status === "estimated" ? (q.value ?? 0) : 0);
      },
      0,
    );
    assert.equal(currentPersonnel, legacyPersonnel, unitId);
  }
  // 4ID old issue table channels explicitly cover all 25 models.
  const fourId = planRecipients.find((item) => item.unitId === "NATO-4ID")!;
  assert.equal(fourId.target["m60-tank"], 260);
  assert.equal(Object.keys(fourId.target).length, 25);
  assert.equal(fourId.channels.prepositioned["m60-tank"], 260);
  assert.equal(fourId.channels.airlift["ah-1"], 30);
  assert.equal(fourId.channels.carried["m203"], 405);
  // Opening reconciliation and depot conservation.
  assert.equal(state.lossLedger?.records.length ?? 0, 0);
  for (const [siteId, depot] of Object.entries(state.reforger!.depots)) {
    for (const [model, item] of Object.entries(depot.models)) {
      assert.equal(item.initial, item.remaining + item.destroyed + item.alliedDrawn + item.reforgerIssued, `${siteId}/${model}`);
      assert.equal(item.destroyed, 0);
      assert.equal(item.alliedDrawn, 0);
      assert.equal(item.reforgerIssued, 0);
    }
  }
  const groupRecords = state.reforger!.reconciliation.filter((item) => item.scope === "group");
  assert.ok(groupRecords.length > 0);
  assert.ok(groupRecords.every((item) => item.depotInitial === Math.floor((item.target * 12000) / 10000)));
  assert.ok(groupRecords.some((item) => (item.extraReserve ?? 0) > 0));
  // Approved ordinary mobilization with overlapping model is rejected.
  const conflictState = buildMobilizationState({
    campaignId: "conflict-test",
    nodes: [
      { id: "theater", parent_id: null, personnel: 0 },
      { id: "blue-command", parent_id: "theater", side: "blue", personnel: 0 },
      { id: "ua", parent_id: "blue-command", side: "blue", personnel: 100 },
      { id: "ub", parent_id: "blue-command", side: "blue", personnel: 100 },
      { id: "ally", parent_id: "blue-command", side: "blue", personnel: 100 },
    ],
    deployments: [],
    plan: {
      planId: "mob-overlap",
      planVersion: "test",
      motherId: "ua",
      nodeId: "ua",
      side: "blue",
      approval: "approved",
      configStatus: "pending",
      orderedHour: 0,
      arrived: { personnel: 100, equipment: { tank: 0 } },
      target: { personnel: 120, equipment: { tank: 10 } },
      normalHours: 4,
    },
  });
  assert.throws(() => attachReforgerPlan(conflictState, makePlan()), /重复给付/);
  // Existing helper state is unaffected by legacy scenario.
  const stateOld = makeState();
  assert.equal(stateOld.reforger?.planVersion, "reforger-test-v1");
  // Missing version in a new save rejects, while a state without reforger keeps old path.
  const broken = structuredClone(stateOld);
  delete (broken.reforger as unknown as Record<string, unknown>).planVersion;
  assert.throws(() => ensureReforgerState(broken), /版本/);
  const oldSave = structuredClone(stateOld);
  delete oldSave.reforger;
  const oldRound = runRound(oldSave, mobilizationReferee(oldSave));
  assert.equal(oldRound.result.r1?.reforger, undefined);
  assert.equal(oldRound.result.candidateState.reforger, undefined);
});
