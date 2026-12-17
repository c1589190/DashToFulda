import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Logger } from "../src/logging/index.js";
import {
  FormationError,
  attachSubtree,
  cloneSubtree,
  createNode,
  deleteNode,
  getAncestors,
  getDescendants,
  getDirectChildren,
  instantiateTemplate,
  moveNode,
  normalizeTemplateLibrary,
  queryByEchelon,
  updateNode,
  type FormationDocument,
} from "../src/formations/index.js";
import { MemorySink } from "./helpers.js";

const q = (value: number) => ({ status: "known" as const, value });
const templates = normalizeTemplateLibrary(
  JSON.parse(readFileSync(resolve(process.cwd(), "assets/orbat/templates/us-army-1980.json"), "utf8")),
);

function baseTree(): FormationDocument {
  return {
    schemaVersion: 2,
    documentId: "ops-doc",
    root_id: "div",
    nodes: [
      { id: "div", parent_id: null, name: "师部", side: "blue", echelon: "division", design: undefined as never, direct: { personnel: q(20), equipment: {} } },
      { id: "bde1", parent_id: "div", name: "第1旅", side: "blue", echelon: "brigade", direct: { personnel: q(10), equipment: {} } },
      { id: "bde2", parent_id: "div", name: "第2旅", side: "blue", echelon: "brigade", direct: { personnel: q(12), equipment: {} } },
      { id: "bn1", parent_id: "bde1", name: "第1营", side: "blue", echelon: "battalion", direct: { personnel: q(100), equipment: { tank: q(10) } } },
      { id: "co1", parent_id: "bn1", name: "第1连", side: "blue", echelon: "company", direct: { personnel: q(30), equipment: { tank: q(4) } } },
    ],
  } as FormationDocument;
}

test("A5 模板实例化与子树克隆 ID 唯一且互不污染", () => {
  let tree = baseTree();
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const first = instantiateTemplate(templates.templates["us-tank-company"]!, {
    side: "blue",
    system: "us-army",
    country: "USA",
    rootName: "A坦克连",
    idPrefix: "aco",
    existingIds: new Set(tree.nodes.map((n) => n.id)),
  }, logger);
  tree = attachSubtree(tree, first.tree, "bde1");
  const second = instantiateTemplate(templates.templates["us-tank-company"]!, {
    side: "blue",
    system: "us-army",
    country: "USA",
    rootName: "B坦克连",
    idPrefix: "bco",
    existingIds: new Set(tree.nodes.map((n) => n.id)),
  }, logger);
  tree = attachSubtree(tree, second.tree, "bde1");
  const ids = new Set(tree.nodes.map((n) => n.id));
  assert.equal(ids.size, tree.nodes.length);
  assert.equal(tree.nodes.length, 5 + 5 + 5);
  assert.equal(sink.records.some((record) => record.event === "formation.instantiated"), true);
  // 修改一个实例不影响另一个实例和模板。
  tree = updateNode(tree, first.rootId, { name: "A连改名", direct: { personnel: q(99), equipment: {} } });
  assert.equal(tree.nodes.find((n) => n.id === second.rootId)?.name, "B坦克连");
  assert.equal(tree.nodes.find((n) => n.id === second.rootId)?.direct.personnel.value, 0);
  assert.equal(templates.templates["us-tank-company"]!.tree.nodes[0]!.name, "坦克连");
  const firstDesc = getDescendants(tree, first.rootId);
  assert.equal(firstDesc.length, 4);
  assert.equal(getAncestors(tree, firstDesc[0]!.id).map((n) => n.id).includes("bde1"), true);

  // 克隆子树到同一上级：新 ID、原树不被修改、修改克隆不污染原树。
  const cloned = cloneSubtree(tree, "bn1", { newParentId: "bde2", idPrefix: "clone" });
  assert.equal(new Set(cloned.tree.nodes.map((n) => n.id)).size, cloned.tree.nodes.length);
  assert.equal(cloned.tree.nodes.length, tree.nodes.length + 2);
  assert.notEqual(cloned.rootId, "bn1");
  assert.equal(getDescendants(cloned.tree, cloned.rootId).length, 1);
  const updatedClone = updateNode(cloned.tree, cloned.rootId, { name: "克隆营", direct: { personnel: q(50), equipment: { tank: q(2) } } });
  assert.equal(updatedClone.nodes.find((n) => n.id === "bn1")?.direct.personnel.value, 100);
  assert.equal(updatedClone.nodes.find((n) => n.id === cloned.rootId)?.direct.personnel.value, 50);
  assert.equal(getDirectChildren(updatedClone, "bde2").some((n) => n.id === cloned.rootId), true);
});

test("A5 节点创建、修改、删除校验、移动隶属与查询", () => {
  let tree = baseTree();
  tree = createNode(tree, {
    id: "pl1",
    parent_id: "co1",
    name: "第1排",
    side: "blue",
    echelon: "platoon",
    direct: { personnel: q(10), equipment: { tank: q(2) } },
  });
  assert.equal(getDirectChildren(tree, "co1")[0]?.id, "pl1");
  assert.equal(queryByEchelon(tree, "platoon").length, 1);
  assert.equal(queryByEchelon(tree, "company", "bn1").length, 1);
  assert.equal(getAncestors(tree, "pl1").map((n) => n.id).join(">"), "div>bde1>bn1>co1");
  assert.deepEqual(getDescendants(tree, "bn1").map((n) => n.id).sort(), ["co1", "pl1"]);
  tree = updateNode(tree, "pl1", { name: "第1坦克排", direct: { personnel: q(16), equipment: { tank: q(4) } } });
  assert.equal(tree.nodes.find((n) => n.id === "pl1")?.direct.personnel.value, 16);

  // 非法操作保持原树不变。
  const before = structuredClone(tree);
  assert.throws(
    () => moveNode(tree, "bde1", "co1"),
    (error: unknown) => error instanceof FormationError && error.code === "CYCLE_MOVE",
  );
  assert.throws(
    () => moveNode(tree, "div", "bde2"),
    (error: unknown) => error instanceof FormationError && error.code === "ROOT_NODE_PROTECTED",
  );
  assert.throws(
    () => deleteNode(tree, "bn1"),
    (error: unknown) => error instanceof FormationError && error.code === "HAS_CHILDREN",
  );
  assert.throws(
    () => deleteNode(tree, "div", { cascade: true }),
    (error: unknown) => error instanceof FormationError && error.code === "ROOT_NODE_PROTECTED",
  );
  assert.deepEqual(tree, before);

  tree = deleteNode(tree, "pl1");
  assert.equal(tree.nodes.some((n) => n.id === "pl1"), false);
  tree = deleteNode(tree, "bn1", { cascade: true });
  assert.equal(tree.nodes.some((n) => n.id === "bn1" || n.id === "co1"), false);

  // 跨阵营移动与节点创建校验。
  const redNode = {
    id: "red-1",
    parent_id: "div",
    name: "红方单位",
    side: "red" as const,
    echelon: "company" as const,
    direct: { personnel: q(1), equipment: {} },
  };
  assert.throws(
    () => createNode(tree, redNode),
    (error: unknown) => error instanceof FormationError && error.code === "CROSS_SIDE_PARENT",
  );
  assert.throws(
    () => createNode(tree, { ...redNode, id: "dup", parent_id: "div" }),
    (error: unknown) => error instanceof FormationError && error.code === "CROSS_SIDE_PARENT",
  );
  assert.throws(
    () => createNode(tree, { ...redNode, id: "bde1", parent_id: "div", side: "blue" }),
    (error: unknown) => error instanceof FormationError && error.code === "DUPLICATE_FORMATION_NODE",
  );
  assert.throws(
    () => createNode(tree, { ...redNode, id: "missing-parent", parent_id: "nope", side: "blue" }),
    (error: unknown) => error instanceof FormationError && error.code === "UNKNOWN_FORMATION_PARENT",
  );
  assert.throws(
    () => cloneSubtree(tree, "nope", { newParentId: "bde1" }),
    (error: unknown) => error instanceof FormationError && error.code === "UNKNOWN_FORMATION_NODE",
  );
});
