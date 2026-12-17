import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLoss,
  applyTemporaryAssignment,
  deployFormationNode,
  getCurrentOperationalStrength,
  getDeploymentStrength,
  getDirectStrength,
  getPermanentFormationStrength,
  reattachFormation,
  syncUnitProjection,
  validateOperationalConsistency,
} from "../src/deployment/index.js";
import { buildOrbatViewData } from "../src/orbat/view-data.js";
import type { FormationDocument } from "../src/formations/index.js";
import { smallCampaignState, smallFormationTree } from "./deployment-fixture.js";
import { deployedTotals } from "./deployment-helpers.js";

const location = { lon: 10, lat: 51 };

function stateWithPlatoon() {
  const tree = smallFormationTree();
  tree.nodes.push({
    id: "pl1",
    parent_id: "co1",
    name: "第1坦克排",
    short_name: "第1坦克排",
    side: "blue",
    system: "us-army",
    country: "USA",
    echelon: "platoon",
    branch: "armor",
    type: "armor",
    direct: {
      personnel: { status: "known", value: 2 },
      equipment: { "m1-tank": { status: "known", value: 1 } },
    },
  });
  const base = smallCampaignState();
  base.formations = tree;
  return syncUnitProjection(base);
}

function intersect(left: readonly string[], right: readonly string[]): string[] {
  const set = new Set(right);
  return left.filter((id) => set.has(id));
}

test("H1 中间层级当前作战兵力排除独立部署营，永久编制仍保留", () => {
  const state = deployFormationNode(smallCampaignState(), {
    id: "det",
    nodeId: "bn1",
    location,
  });
  const brigade = getCurrentOperationalStrength(state, "bde1");
  const battalion = getDeploymentStrength(state, "det");
  assert.deepEqual(brigade.includedNodeIds, ["bde1", "bn2"]);
  assert.deepEqual(battalion.includedNodeIds, ["bn1", "co1", "co2"]);
  assert.deepEqual(intersect(brigade.includedNodeIds, battalion.includedNodeIds), []);
  assert.equal(brigade.personnel.total, 10);
  assert.equal(battalion.personnel.total, 25);
  assert.equal(getCurrentOperationalStrength(state, "div").personnel.total, 40);
  assert.equal(getDeploymentStrength(state, "div-main").personnel.total, 40);
  assert.equal(getDeploymentStrength(state, "div-main").includedNodeIds.includes("bn1"), false);
  assert.equal(getCurrentOperationalStrength(state, "bn2").personnel.total, 5);
  assert.equal(getCurrentOperationalStrength(state, "bde2").personnel.total, 20);
  const permanent = getPermanentFormationStrength(state, "bde1");
  assert.deepEqual(permanent.includedNodeIds, ["bde1", "bn1", "co1", "co2", "bn2"]);
  assert.equal(permanent.personnel.total, 35);
  assert.equal(getDirectStrength(state, "bn1").personnel.total, 5);
  assert.equal(validateOperationalConsistency(state).ok, true);

  const reattached = reattachFormation(state, "det");
  assert.equal(getCurrentOperationalStrength(reattached, "bde1").personnel.total, 35);
  assert.equal(getCurrentOperationalStrength(reattached, "bde1").includedNodeIds.length, 5);
  assert.equal(getCurrentOperationalStrength(reattached, "div").personnel.total, 65);
  assert.equal(getDeploymentStrength(reattached, "div-main").includedNodeIds.includes("bn1"), true);
  assert.equal(validateOperationalConsistency(reattached).ok, true);
});

test("H1 旅/营/连/排嵌套独立部署逐层排除，查询节点集合无交集", () => {
  let state = stateWithPlatoon();
  assert.equal(getCurrentOperationalStrength(state, "div").personnel.total, 67);
  state = deployFormationNode(state, { id: "det-bn1", nodeId: "bn1", location });
  state = deployFormationNode(state, { id: "det-co1", nodeId: "co1", location });
  state = deployFormationNode(state, { id: "det-pl1", nodeId: "pl1", location });

  const main = getDeploymentStrength(state, "div-main");
  const bde1 = getCurrentOperationalStrength(state, "bde1");
  const bn1 = getCurrentOperationalStrength(state, "bn1");
  const co1 = getCurrentOperationalStrength(state, "co1");
  const pl1 = getCurrentOperationalStrength(state, "pl1");
  const detBn1 = getDeploymentStrength(state, "det-bn1");
  const detCo1 = getDeploymentStrength(state, "det-co1");
  const detPl1 = getDeploymentStrength(state, "det-pl1");
  assert.deepEqual(bde1.includedNodeIds, ["bde1", "bn2"]);
  assert.deepEqual(bn1.includedNodeIds, ["bn1", "co2"]);
  assert.deepEqual(co1.includedNodeIds, ["co1"]);
  assert.deepEqual(pl1.includedNodeIds, ["pl1"]);
  assert.deepEqual(detBn1.includedNodeIds, ["bn1", "co2"]);
  assert.deepEqual(detCo1.includedNodeIds, ["co1"]);
  assert.deepEqual(detPl1.includedNodeIds, ["pl1"]);
  const groups = [main.includedNodeIds, detBn1.includedNodeIds, detCo1.includedNodeIds, detPl1.includedNodeIds];
  for (let i = 0; i < groups.length; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      assert.deepEqual(intersect(groups[i]!, groups[j]!), []);
    }
  }
  assert.deepEqual(intersect(bde1.includedNodeIds, detBn1.includedNodeIds), []);
  assert.deepEqual(intersect(bn1.includedNodeIds, detCo1.includedNodeIds), []);
  assert.equal(bde1.personnel.total, 10);
  assert.equal(detBn1.personnel.total, 15);
  assert.equal(detCo1.personnel.total, 10);
  assert.equal(detPl1.personnel.total, 2);
  assert.equal(main.personnel.total, 40);
  assert.equal(main.personnel.total + detBn1.personnel.total + detCo1.personnel.total + detPl1.personnel.total, 67);
  const permanent = getPermanentFormationStrength(state, "bde1");
  assert.deepEqual([...permanent.includedNodeIds].sort(), ["bde1", "bn1", "bn2", "co1", "co2", "pl1"]);
  assert.equal(permanent.personnel.total, 37);

  let reattached = reattachFormation(state, "det-pl1");
  assert.equal(getCurrentOperationalStrength(reattached, "co1").personnel.total, 12);
  assert.equal(reattached.units?.["det-co1"]?.personnel, 12);
  reattached = reattachFormation(reattached, "det-co1");
  assert.equal(getCurrentOperationalStrength(reattached, "bn1").personnel.total, 27);
  assert.equal(getCurrentOperationalStrength(reattached, "bde1").personnel.total, 10);
  assert.equal(validateOperationalConsistency(reattached).ok, true);
});

test("H1 临时配属不改变永久编制与当前作战兵力，战损后视图与领域查询一致", () => {
  let state = stateWithPlatoon();
  state = deployFormationNode(state, { id: "det-bn1", nodeId: "bn1", location });
  const permanentBefore = getPermanentFormationStrength(state, "div").personnel.total;
  const assignments = applyTemporaryAssignment(state.formations, state.commandAssignments, "bde2", "blue:northag");
  state = { ...state, commandAssignments: assignments };
  assert.equal(getPermanentFormationStrength(state, "div").personnel.total, permanentBefore);
  assert.equal(getCurrentOperationalStrength(state, "bde1").personnel.total, 10);
  assert.equal(getPermanentFormationStrength(state, "bde1").includedNodeIds.includes("bn1"), true);

  state = applyLoss(state, { id: "agg-main", deploymentId: "div-main", personnel: 5 }).state;
  state = applyLoss(state, { id: "direct-co2", formationNodeId: "co2", personnel: 2 }).state;
  assert.equal(getCurrentOperationalStrength(state, "bde1").personnel.total, 10);
  assert.equal(getDeploymentStrength(state, "det-bn1").personnel.total, 25);
  assert.equal(getDirectStrength(state, "co2").personnel.total, 8);
  assert.equal(getDeploymentStrength(state, "div-main").personnel.total, 35);
  assert.equal(getPermanentFormationStrength(state, "div").personnel.total, 65);
  assert.equal(deployedTotals(state).personnel, 60);

  const view = buildOrbatViewData(state.formations as FormationDocument, { state });
  for (const node of state.formations.nodes) {
    const domain = getCurrentOperationalStrength(state, node.id);
    const rendered = view.nodes[node.id]!;
    assert.equal(rendered.operational.personnel.total, domain.personnel.total, node.id);
    assert.equal(rendered.operational.complete, domain.complete, node.id);
    assert.deepEqual(
      Object.keys(rendered.operational.equipment).sort(),
      Object.keys(domain.equipment).filter((key) => (domain.equipment[key]?.total ?? 0) !== 0).sort(),
      node.id,
    );
  }
  assert.equal(view.nodes.bde1?.operational.personnel.total, 10);
  assert.equal(view.nodes.bn1?.operational.personnel.total, 25);
  assert.equal(view.nodes.co2?.operational.personnel.total, 8);
  assert.equal(view.nodes.div?.operational.personnel.total, 35);
  assert.equal(view.nodes.div?.permanent.personnel.total, 65);
  assert.equal(view.nodes.bn1?.deployment?.id, "det-bn1");

  const merged = reattachFormation(state, "det-bn1");
  assert.equal(deployedTotals(merged).personnel, 60);
  assert.equal(getCurrentOperationalStrength(merged, "bde1").personnel.total, 35);
  assert.equal(getCurrentOperationalStrength(merged, "div").personnel.total, 60);
  assert.equal(getPermanentFormationStrength(merged, "div").personnel.total, 65);
  assert.equal(merged.units?.["div-main"]?.personnel, 60);
  assert.equal(validateOperationalConsistency(merged).ok, true);
});
