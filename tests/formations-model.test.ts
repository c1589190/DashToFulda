import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  FormationError,
  compareDocumentToStandard,
  compareNodeToStandard,
  normalizeEquipmentCatalog,
  normalizeTemplateLibrary,
  resolveEquipmentId,
  mergeEquipmentCatalogs,
  summarizeFormationDocument,
  summarizeNode,
  validateFormationTree,
  type FormationDocument,
  type FormationNode,
  type FormationTree,
} from "../src/formations/index.js";

const q = (value: number) => ({ status: "known" as const, value });

function node(
  id: string,
  parent_id: string | null,
  echelon: FormationNode["echelon"],
  personnel: number,
  equipment: Record<string, number> = {},
  side?: "red" | "blue",
): FormationNode {
  return {
    id,
    parent_id,
    name: id,
    ...(side ? { side } : {}),
    side: side ?? "blue",
    system: "us-army",
    echelon,
    branch: "infantry",
    type: "infantry",
    direct: {
      personnel: q(personnel),
      equipment: Object.fromEntries(Object.entries(equipment).map(([key, value]) => [key, q(value)])),
    },
  };
}

test("A1 任意深度树、美军师旅体系、苏军师团体系与跳级隶属", () => {
  const usNodes: FormationNode[] = [
    node("corps", null, "corps", 20, {}, "blue"),
    node("div", "corps", "division", 30, {}, "blue"),
    node("bde", "div", "brigade", 10, {}, "blue"),
    node("bn", "bde", "battalion", 8, {}, "blue"),
    node("co", "bn", "company", 4, {}, "blue"),
    node("plt", "co", "platoon", 16, { "m1-tank": 4 }, "blue"),
    node("squad", "plt", "squad", 4, {}, "blue"),
  ];
  const us: FormationTree = { root_id: "corps", nodes: usNodes };
  validateFormationTree(us);
  const platoonSummary = summarizeNode(us, "plt");
  assert.equal(platoonSummary.personnel.total, 20);
  assert.equal(platoonSummary.equipment["m1-tank"]?.total, 4);
  const divSummary = summarizeNode(us, "div");
  assert.equal(divSummary.personnel.total, 72);
  assert.equal(divSummary.includedNodeIds.length, 6);
  assert.deepEqual(divSummary.includedNodeIds.filter((id) => id === "plt"), ["plt"]);

  const soviet: FormationTree = {
    root_id: "army",
    nodes: [
      node("army", null, "army", 50, {}, "red"),
      node("div", "army", "division", 40, {}, "red"),
      node("regt", "div", "regiment", 30, {}, "red"),
      node("bn", "regt", "battalion", 20, {}, "red"),
      node("indep", "div", "battalion", 12, { "t-80-tank": 3 }, "red"),
    ],
  };
  validateFormationTree(soviet);
  assert.equal(
    summarizeNode(soviet, "regt").includedNodeIds.includes("indep"),
    false,
  );
  assert.equal(summarizeNode(soviet, "div").personnel.total, 102);
  assert.equal(summarizeNode(soviet, "div").equipment["t-80-tank"]?.total, 3);
});

test("A1 校验重复 ID、循环、未知父节点、多个根与跨阵营隶属", () => {
  assert.throws(
    () => validateFormationTree({ root_id: "a", nodes: [node("a", null, "division", 1), node("a", null, "division", 1)] }),
    (error: unknown) => error instanceof FormationError && error.code === "DUPLICATE_FORMATION_NODE",
  );
  assert.throws(
    () =>
      validateFormationTree({
        root_id: "a",
        nodes: [node("a", null, "division", 1), node("b", "c", "company", 1), node("c", "b", "company", 1)],
      }),
    (error: unknown) => error instanceof FormationError && error.code === "FORMATION_CYCLE",
  );
  assert.throws(
    () => validateFormationTree({ root_id: "a", nodes: [node("a", null, "division", 1), node("b", "missing", "company", 1)] }),
    (error: unknown) => error instanceof FormationError && error.code === "UNKNOWN_FORMATION_PARENT",
  );
  assert.throws(
    () => validateFormationTree({ root_id: "a", nodes: [node("a", null, "division", 1), node("b", null, "company", 1)] }),
    (error: unknown) => error instanceof FormationError && error.code === "MULTIPLE_ROOTS",
  );
  assert.throws(
    () =>
      validateFormationTree({
        root_id: "a",
        nodes: [node("a", null, "division", 1, {}, "blue"), node("b", "a", "company", 1, {}, "red")],
      }),
    (error: unknown) => error instanceof FormationError && error.code === "CROSS_SIDE_PARENT",
  );
  assert.throws(
    () =>
      validateFormationTree({
        root_id: "a",
        nodes: [{ ...node("a", null, "division", 1), echelon: "not-a-level" as never }],
      }),
    (error: unknown) => error instanceof FormationError && error.code === "INVALID_ECHELON",
  );
});

test("A3 直属与递归汇总、未知不等于零、估算与已知区分、标准与实际对照", () => {
  const doc: FormationDocument = {
    root_id: "co",
    nodes: [
      node("co", null, "company", 8, { "m1-tank": 2 }),
      node("p1", "co", "platoon", 16, { "m1-tank": 4 }),
      node("p2", "co", "platoon", 16, { "m1-tank": 4 }),
      {
        ...node("p3", "co", "platoon", 0),
        direct: {
          personnel: { status: "unknown", note: "未上报" },
          equipment: { "m1-tank": { status: "estimated", value: 4, basis: "估算" } },
        },
      },
    ],
    ideal: {
      root_id: "co",
      nodes: [
        node("co", null, "company", 8, { "m1-tank": 2 }),
        node("p1", "co", "platoon", 17, { "m1-tank": 4 }),
        node("p2", "co", "platoon", 16, { "m1-tank": 4 }),
        node("p3", "co", "platoon", 16, { "m1-tank": 4 }),
      ],
    },
  };
  const actual = summarizeNode(doc, "co");
  assert.equal(actual.direct?.personnel.value, 8);
  assert.equal(actual.direct?.equipment["m1-tank"]?.value, 2);
  assert.equal(actual.personnel.knownValue, 40);
  assert.equal(actual.personnel.complete, false);
  assert.equal(actual.personnel.hasUnknown, true);
  assert.equal(actual.personnel.missing[0]?.nodeId, "p3");
  assert.equal(actual.equipment["m1-tank"]?.knownValue, 10);
  assert.equal(actual.equipment["m1-tank"]?.estimatedValue, 4);
  assert.equal(actual.equipment["m1-tank"]?.total, 14);
  assert.equal(actual.equipment["m1-tank"]?.complete, true);
  assert.equal(summarizeNode(doc, "p3").personnel.total, 0);
  const docSummary = summarizeFormationDocument(doc);
  assert.equal(docSummary.actual.equipment["m1-tank"]?.total, 14);
  assert.equal(docSummary.ideal?.personnel.total, 57);
  const comparison = compareNodeToStandard(doc, doc.ideal!, "p1");
  assert.equal(comparison.status, "different");
  assert.equal(comparison.personnel.delta, -1);
  const all = compareDocumentToStandard(doc);
  assert.equal(all.find((item) => item.nodeId === "p1")?.status, "different");
  assert.equal(all.find((item) => item.nodeId === "co")?.status, "different");
  assert.equal(all.find((item) => item.nodeId === "p2")?.status, "match");

  const zeroTree: FormationTree = {
    root_id: "r",
    nodes: [
      { ...node("r", null, "company", 0), direct: { personnel: { status: "unknown" }, equipment: { truck: { status: "known", value: 0 } } } },
    ],
  };
  const zeroSummary = summarizeNode(zeroTree, "r");
  assert.equal(zeroSummary.personnel.total, 0);
  assert.equal(zeroSummary.personnel.hasUnknown, true);
  assert.equal(zeroSummary.equipment.truck?.total, 0);
  assert.equal(zeroSummary.equipment.truck?.complete, true);
});

test("A4 装备目录稳定 ID、别名归一与冲突拒绝", () => {
  const catalog = normalizeEquipmentCatalog(
    JSON.parse(readFileSync(resolve(process.cwd(), "assets/orbat/equipment-catalog.json"), "utf8")),
  );
  assert.equal(Object.keys(catalog.equip).length >= 20, true);
  assert.equal(resolveEquipmentId(catalog, "M1 Abrams"), "m1-tank");
  assert.equal(resolveEquipmentId(catalog, "M1 坦克"), "m1-tank");
  assert.equal(resolveEquipmentId(catalog, "m1-tank"), "m1-tank");
  assert.equal(resolveEquipmentId(catalog, "M2 步战车"), "m2-ifv");

  const summary = summarizeNode(
    {
      root_id: "r",
      nodes: [
        node("r", null, "company", 10, { "m1-tank": 2, "M1 Abrams": 3 }),
      ],
    },
    "r",
    { catalog },
  );
  assert.equal(summary.equipment["m1-tank"]?.total, 5);

  assert.throws(
    () =>
      normalizeEquipmentCatalog({
        version: 1,
        equip: {
          a: { id: "a", name: "坦克", aliases: ["Tank"] },
          b: { id: "b", name: "装甲车", aliases: ["tank"] },
        },
      }),
    (error: unknown) => error instanceof FormationError && error.code === "DUPLICATE_EQUIPMENT",
  );
  const merged = mergeEquipmentCatalogs(
    normalizeEquipmentCatalog({ version: 1, equip: { a: { id: "a", name: "坦克" } } }),
    normalizeEquipmentCatalog({ version: 1, equip: { a: { id: "a", name: "坦克" } } }),
  );
  assert.equal(Object.keys(merged.equip).length, 1);
  assert.throws(
    () =>
      mergeEquipmentCatalogs(
        normalizeEquipmentCatalog({ version: 1, equip: { a: { id: "a", name: "坦克" } } }),
        normalizeEquipmentCatalog({ version: 1, equip: { a: { id: "a", name: "另一坦克" } } }),
      ),
    (error: unknown) => error instanceof FormationError && error.code === "DUPLICATE_EQUIPMENT",
  );
});

test("A1/A4 模板库校验与资产模板可用", () => {
  const templates = normalizeTemplateLibrary(
    JSON.parse(readFileSync(resolve(process.cwd(), "assets/orbat/templates/us-army-1980.json"), "utf8")),
  );
  assert.equal(Object.keys(templates.templates).length >= 5, true);
  assert.equal(templates.templates["us-tank-company"]?.tree.nodes.length, 5);
  assert.throws(
    () => normalizeTemplateLibrary({ version: 1, templates: { bad: { id: "bad", name: "坏", tree: { root_id: "x", nodes: [] } } } }),
    (error: unknown) => error instanceof FormationError && error.code === "INVALID_TEMPLATE",
  );
});
