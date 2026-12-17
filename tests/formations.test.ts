import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  FormationError,
  summarizeFormationDocument,
  summarizeNode,
  validateFormationTree,
  type FormationDocument,
  type FormationTree,
} from "../src/formations/tree.js";
import {
  applyTemporaryAssignment,
  canCommand,
  commandableNodes,
  effectiveSeat,
} from "../src/formations/assignment.js";

function loadSample(): FormationDocument {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), "assets/samples/formation-tree.json"), "utf8"),
  ) as FormationDocument;
}

test("2.1 独立 JSON 样例汇总实编、可选模板与直属数量", () => {
  const doc = loadSample();
  const summary = summarizeFormationDocument(doc);
  const actual = summary.actual;
  assert.equal(actual.personnel.knownValue, 155);
  assert.equal(actual.personnel.total, 155);
  assert.equal(actual.personnel.complete, false);
  assert.equal(actual.personnel.hasUnknown, true);
  assert.equal(
    actual.personnel.missing.some(
      (item) => item.nodeId === "bn-b" && item.item === "personnel" && item.status === "unknown",
    ),
    true,
  );
  assert.equal(actual.equipment.tank?.knownValue, 12);
  assert.equal(actual.equipment.tank?.hasAmbiguous, true);
  assert.equal(actual.equipment.tank?.complete, false);
  assert.equal(actual.equipment.ifv?.estimatedValue, 3);
  assert.equal(actual.equipment.ifv?.knownValue, 14);
  assert.equal(actual.equipment.ifv?.total, 17);
  assert.equal(actual.equipment.ifv?.complete, true);
  assert.equal(actual.equipment.truck?.total, 0);
  assert.equal(actual.equipment.truck?.complete, false);
  assert.equal(actual.equipment.truck?.hasUnknown, true);
  assert.equal(
    actual.equipment.truck?.missing.some((item) => item.nodeId === "co-b1"),
    true,
  );
  // 零值是已知数量，不与未知混同。
  const zeroNode = summarizeNode(doc, "bn-a");
  assert.equal(zeroNode.equipment.truck?.total, 0);
  assert.equal(zeroNode.equipment.truck?.complete, true);
  assert.deepEqual(zeroNode.equipment.truck?.missing, []);
  assert.equal(summary.ideal?.personnel.total, 134);
  assert.equal(summary.ideal?.personnel.complete, true);
  assert.equal(actual.includedNodeIds.length, doc.nodes.length);
});

test("2.1 校验重复节点、循环隶属、未知上级与非法数量", () => {
  const duplicate: FormationTree = {
    root_id: "a",
    nodes: [
      { id: "a", parent_id: null, direct: { personnel: { status: "known", value: 1 } } },
      { id: "a", parent_id: null, direct: { personnel: { status: "known", value: 1 } } },
    ],
  };
  assert.throws(
    () => validateFormationTree(duplicate),
    (error: unknown) => error instanceof FormationError && error.code === "DUPLICATE_FORMATION_NODE",
  );
  const cycle: FormationTree = {
    root_id: "a",
    nodes: [
      { id: "a", parent_id: null, direct: { personnel: { status: "known", value: 1 } } },
      { id: "b", parent_id: "c", direct: { personnel: { status: "known", value: 1 } } },
      { id: "c", parent_id: "b", direct: { personnel: { status: "known", value: 1 } } },
    ],
  };
  assert.throws(
    () => validateFormationTree(cycle),
    (error: unknown) => error instanceof FormationError && error.code === "FORMATION_CYCLE",
  );
  const badParent: FormationTree = {
    root_id: "a",
    nodes: [
      { id: "a", parent_id: null, direct: { personnel: { status: "known", value: 1 } } },
      { id: "b", parent_id: "missing", direct: { personnel: { status: "known", value: 1 } } },
    ],
  };
  assert.throws(
    () => validateFormationTree(badParent),
    (error: unknown) => error instanceof FormationError && error.code === "UNKNOWN_FORMATION_PARENT",
  );
  const badQuantity: FormationTree = {
    root_id: "a",
    nodes: [
      {
        id: "a",
        parent_id: null,
        direct: { personnel: { status: "known", value: -1 } },
      },
    ],
  };
  assert.throws(
    () => validateFormationTree(badQuantity),
    (error: unknown) => error instanceof FormationError && error.code === "INVALID_QUANTITY",
  );
  const unknownRoot: FormationTree = {
    root_id: "missing",
    nodes: [],
  };
  assert.throws(
    () => validateFormationTree(unknownRoot),
    (error: unknown) => error instanceof FormationError && error.code === "UNKNOWN_FORMATION_ROOT",
  );
});

test("2.2 临时指挥配属改变权限且不改变永久隶属和总数", () => {
  const doc = loadSample();
  const tree = doc;
  const baseAssignments = { "tf-1": "red:fulda" as const };
  const beforeSummary = summarizeNode(tree, tree.root_id);
  assert.equal(canCommand(tree, baseAssignments, "red:fulda", "bn-b"), true);
  assert.equal(canCommand(tree, baseAssignments, "red:fulda", "co-b1"), true);
  assert.equal(canCommand(tree, baseAssignments, "red:northag", "bn-b"), false);
  assert.deepEqual(commandableNodes(tree, baseAssignments, "red:northag"), []);

  const transferred = applyTemporaryAssignment(
    tree,
    baseAssignments,
    "bn-b",
    "red:northag",
  );
  assert.equal(effectiveSeat(tree, transferred, "bn-b"), "red:northag");
  assert.equal(effectiveSeat(tree, transferred, "co-b1"), "red:northag");
  assert.equal(canCommand(tree, transferred, "red:northag", "bn-b"), true);
  assert.equal(canCommand(tree, transferred, "red:northag", "co-b1"), true);
  assert.equal(canCommand(tree, transferred, "red:fulda", "bn-b"), false);
  assert.equal(canCommand(tree, transferred, "red:fulda", "bn-a"), true);
  // 永久隶属保持原上级。
  assert.equal(tree.nodes.find((node) => node.id === "bn-b")?.parent_id, "tf-1");
  assert.deepEqual(commandableNodes(tree, transferred, "red:northag"), ["bn-b", "co-b1"]);
  // 汇总基于永久编制树，配属变化不重复统计人员装备。
  const afterSummary = summarizeNode(tree, tree.root_id);
  assert.deepEqual(afterSummary, beforeSummary);
  assert.equal(afterSummary.includedNodeIds.filter((id) => id === "bn-b").length, 1);
});
