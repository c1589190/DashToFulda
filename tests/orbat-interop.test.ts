import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  FormationError,
  normalizeEquipmentCatalog,
  normalizeTemplateLibrary,
  summarizeNode,
  validateFormationTree,
  type FormationDocument,
} from "../src/formations/index.js";
import {
  exportOrbat,
  importOrbatPayload,
} from "../src/orbat/interop.js";
import { buildSyntheticUsArmoredDivision } from "../src/orbat/sample-division.js";
import { Logger } from "../src/logging/index.js";
import { MemorySink } from "./helpers.js";

const assetsDir = resolve(process.cwd(), "assets");
const catalog = normalizeEquipmentCatalog(
  JSON.parse(readFileSync(resolve(assetsDir, "orbat/equipment-catalog.json"), "utf8")),
);
const templates = normalizeTemplateLibrary(
  JSON.parse(readFileSync(resolve(assetsDir, "orbat/templates/us-army-1980.json"), "utf8")),
);

function rawArmyTree() {
  return {
    name: "测试旅",
    type: "mech",
    echelon: "brigade",
    personnel: 30,
    equipment: [
      { name: "M1 Abrams", count: 2, orbat: { status: "estimate", source: { title: "估算来源" } } },
      { name: "M1 坦克", count: 1 },
      { name: "Unknown Weapon", count: 7 },
      { name: "M113", count: 0 },
    ],
    children: [
      {
        name: "装甲连",
        type: "armor",
        echelon: "company",
        personnel: 0,
        equipment: [],
        children: [
          {
            name: "装甲排",
            type: "armor",
            echelon: "platoon",
            personnel: 0,
            custom: {
              orbat: {
                version: 1,
                personnel: { status: "unknown", source: { title: "缺报名册" } },
                equipmentList: { status: "estimate", source: { title: "估算装备" } },
              },
            },
            equipment: [
              { name: "M1 Abrams", count: 4, orbat: { status: "estimate", source: { title: "估算装备" } } },
            ],
          },
        ],
      },
    ],
  };
}

test("D1 裸编制树导入：ID 映射、数量证据、别名归一、未知装备建项与丢失报告", () => {
  const imported = importOrbatPayload(rawArmyTree(), {
    side: "blue",
    system: "us-army",
    country: "USA",
    name: "导入测试旅",
    idPrefix: "t",
    catalog,
  });
  assert.equal(imported.format, "raw-tree");
  assert.equal(imported.documents.length, 1);
  const result = imported.documents[0]!;
  const document = result.document;
  validateFormationTree(document);
  assert.equal(document.nodes.length, 3);
  const root = document.nodes.find((node) => node.name === "测试旅")!;
  const company = document.nodes.find((node) => node.name === "装甲连")!;
  const platoon = document.nodes.find((node) => node.name === "装甲排")!;
  assert.equal(company.parent_id, root.id);
  assert.equal(platoon.parent_id, company.id);
  assert.equal(result.idMapping["root"], root.id);
  assert.equal(result.idMapping["root.0"], company.id);
  assert.equal(result.idMapping["root.0.0"], platoon.id);
  assert.equal(new Set(document.nodes.map((node) => node.id)).size, 3);
  assert.equal(result.lossReport.some((item) => item.code === "id-generated" && item.count === 3), true);
  assert.equal(result.lossReport.some((item) => item.code === "equipment-created"), true);
  assert.equal(result.lossReport.some((item) => item.code === "legacy-zero-ambiguous"), true);

  // 别名 "M1 Abrams"/"M1 坦克" 归一到同一稳定装备 ID；未知装备建立确定性目录项。
  assert.equal(root.direct.equipment?.["m1-tank"]?.status, "estimated");
  assert.equal(root.direct.equipment?.["m1-tank"]?.value, 3);
  assert.equal(root.direct.equipment?.["m1-tank"]?.basis?.includes("估算来源"), true);
  const createdKey = Object.keys(root.direct.equipment ?? {}).find((key) => key.startsWith("eq-"));
  assert.ok(createdKey);
  assert.equal(root.direct.equipment?.[createdKey!]?.value, 7);
  assert.equal(Object.keys(imported.catalog!.equip).includes(createdKey!), true);
  assert.equal(result.equipmentMapping["Unknown Weapon"], createdKey);
  // 无证据零值保留为歧义；无证据已知正值保持 known。
  assert.equal(root.direct.personnel.status, "known");
  assert.equal(root.direct.personnel.value, 30);
  assert.equal(company.direct.personnel.status, "ambiguous");
  assert.equal(root.direct.equipment?.["m113-apc"]?.status, "ambiguous");
  assert.equal(Object.keys(company.direct.equipment ?? {}).length, 0);
  // unknown 与 estimate 保留。
  assert.equal(platoon.direct.personnel.status, "unknown");
  assert.equal(platoon.direct.personnel.note, "缺报名册");
  assert.equal(platoon.direct.equipment?.["m1-tank"]?.status, "estimated");
  assert.equal(platoon.direct.equipment?.["m1-tank"]?.value, 4);
  // 来源与体系字段。
  assert.equal(root.system, "us-army");
  assert.equal(root.country, "USA");
  assert.equal(root.side, "blue");
  assert.equal(root.echelon, "brigade");
  const summary = summarizeNode(document, document.root_id);
  assert.equal(summary.personnel.complete, false);
  assert.equal(summary.personnel.knownValue, 30);
  assert.equal(summary.personnel.missing.some((item) => item.nodeId === platoon.id), true);
  assert.equal(summary.equipment["m1-tank"]?.total, 7);
});

test("D1 导入拒绝重复 ID 与非法结构", () => {
  const dupTree = {
    name: "重复",
    type: "infantry",
    echelon: "company",
    personnel: 1,
    equipment: [],
    custom: { dashtofulda: { version: 1, id: "dup" } },
    children: [
      {
        name: "子一",
        type: "infantry",
        echelon: "platoon",
        personnel: 1,
        equipment: [],
        custom: { dashtofulda: { version: 1, id: "dup" } },
      },
    ],
  };
  assert.throws(
    () => importOrbatPayload(dupTree, { side: "blue" }),
    (error: unknown) => error instanceof FormationError && error.code === "DUPLICATE_FORMATION_NODE",
  );
  assert.throws(
    () => importOrbatPayload({ name: "坏层级", type: "infantry", echelon: "not-real", personnel: 1, equipment: [] }, { side: "blue" }),
    (error: unknown) => error instanceof FormationError && error.code === "INVALID_ECHELON",
  );
  assert.throws(() => importOrbatPayload("not json", {}), (error: unknown) => error instanceof FormationError);
});

test("D1 原生导出与再导入无损保留 ID、状态、来源、标准与模板引用", () => {
  const { document } = buildSyntheticUsArmoredDivision({ assetsDir });
  const exported = exportOrbat(document, "native", { catalog, templates });
  assert.equal(exported.lossReport.length, 0);
  const imported = importOrbatPayload(exported.payload);
  assert.equal(imported.format, "native");
  const restored = imported.documents[0]!.document;
  assert.equal(restored.nodes.length, document.nodes.length);
  assert.equal(restored.ideal?.nodes.length, document.ideal?.nodes.length);
  assert.deepEqual(restored.nodes[0], document.nodes[0]);
  assert.deepEqual(restored.equipmentCatalogRef, document.equipmentCatalogRef);
  assert.equal(imported.documents[0]!.lossReport.length, 0);
  assert.equal(imported.documents[0]!.idMapping[document.root_id], document.root_id);
  assert.equal(Object.keys(imported.catalog!.equip).length, Object.keys(catalog.equip).length);
});

test("D1 mil-org 往返保留结构、证据状态、来源、模板与标准编制并报告兼容损失", () => {
  const snippet: FormationDocument = {
    schemaVersion: 2,
    documentId: "interop-small",
    root_id: "r",
    metadata: { title: "互操作小样例", synthetic: true },
    nodes: [
      {
        id: "r",
        parent_id: null,
        name: "测试营",
        short_name: "一营",
        callsign: "1 BN",
        side: "blue",
        system: "us-army",
        country: "USA",
        echelon: "battalion",
        branch: "armor",
        type: "armor",
        template_id: "us-tank-company",
        source: { kind: "synthetic", note: "合成样例" },
        direct: {
          personnel: { status: "estimated", value: 40, basis: "估算依据", confidence: 0.6 },
          equipment: {
            "m1-tank": { status: "estimated", value: 10, basis: "装备估算" },
            "m113-apc": { status: "unknown", note: "缺报" },
            "m35-truck": { status: "ambiguous", note: "旧资料歧义" },
            "m2-ifv": { status: "known", value: 0 },
          },
        },
        metadata: { custom: { legacyNote: "keep" }, templateNodeId: "tank-company-root" },
      },
      {
        id: "c",
        parent_id: "r",
        name: "第1连",
        side: "blue",
        system: "us-army",
        country: "USA",
        echelon: "company",
        branch: "armor",
        type: "armor",
        direct: { personnel: { status: "known", value: 56 }, equipment: { "m1-tank": { status: "known", value: 14 } } },
      },
    ],
    ideal: {
      root_id: "r",
      nodes: [
        {
          id: "r",
          parent_id: null,
          name: "测试营标准",
          side: "blue",
          echelon: "battalion",
          direct: { personnel: { status: "known", value: 50 }, equipment: { "m1-tank": { status: "known", value: 14 } } },
        },
      ],
    },
  };
  const exported = exportOrbat(snippet, "mil-org", { catalog, templates, name: "互操作小样例" });
  const payload = exported.payload as Record<string, unknown>;
  assert.equal(payload.kind, "mil-org");
  assert.equal(payload.version, 1);
  assert.equal(typeof payload.data, "object");
  const lossCodes = exported.lossReport.map((item) => item.code);
  for (const code of ["internal-node-ids", "extension-metadata", "evidence-metadata", "templates", "equipment-catalog", "equipment-aliases", "history"]) {
    assert.equal(lossCodes.includes(code), true, code);
  }
  const imported = importOrbatPayload(payload, {});
  assert.equal(imported.format, "mil-org");
  const restored = imported.documents[0]!.document;
  assert.equal(restored.nodes.length, 2);
  assert.equal(restored.nodes[0]!.id, "r");
  assert.equal(restored.nodes[1]!.parent_id, "r");
  assert.equal(restored.nodes[0]!.short_name, "一营");
  assert.equal(restored.nodes[0]!.callsign, "1 BN");
  assert.equal(restored.nodes[0]!.template_id, "us-tank-company");
  assert.equal(restored.nodes[0]!.source?.kind, "synthetic");
  assert.equal(restored.nodes[0]!.source?.note, "合成样例");
  assert.equal(restored.nodes[0]!.direct.personnel.status, "estimated");
  assert.equal(restored.nodes[0]!.direct.personnel.value, 40);
  assert.equal(restored.nodes[0]!.direct.personnel.basis?.includes("估算依据") ?? false, true);
  assert.equal(restored.nodes[0]!.direct.equipment?.["m1-tank"]?.status, "estimated");
  assert.equal(restored.nodes[0]!.direct.equipment?.["m1-tank"]?.value, 10);
  assert.equal(restored.nodes[0]!.direct.equipment?.["m1-tank"]?.basis?.includes("装备估算") ?? false, true);
  assert.equal(restored.nodes[0]!.direct.equipment?.["m113-apc"]?.status, "unknown");
  assert.equal(restored.nodes[0]!.direct.equipment?.["m35-truck"]?.status, "ambiguous");
  assert.equal(restored.nodes[0]!.direct.equipment?.["m2-ifv"]?.status, "known");
  assert.equal(restored.nodes[0]!.direct.equipment?.["m2-ifv"]?.value, 0);
  assert.equal((restored.nodes[0]!.metadata?.custom as Record<string, unknown>)?.legacyNote, "keep");
  assert.equal(restored.nodes[0]!.metadata?.templateNodeId, "tank-company-root");
  assert.equal(restored.metadata?.synthetic, true);
  assert.equal(restored.ideal?.nodes.length, 1);
  assert.equal(restored.ideal?.nodes[0]!.name, "测试营标准");
  // 目录别名仍可解析。
  assert.equal(imported.catalog?.equip["m1-tank"]?.aliases?.includes("M1 Abrams"), true);
  assert.equal(imported.templates?.templates["us-tank-company"]?.tree.nodes.length, 5);
  // 再次导入结果一致。
  const reexported = exportOrbat(restored, "mil-org", { catalog: imported.catalog, templates: imported.templates, name: "互操作小样例" });
  const reimported = importOrbatPayload(reexported.payload, {});
  const restoredAgain = reimported.documents[0]!.document;
  assert.equal(restoredAgain.nodes.length, restored.nodes.length);
  assert.equal(restoredAgain.nodes[0]!.direct.personnel.status, "estimated");
  assert.equal(restoredAgain.nodes[0]!.direct.equipment?.["m1-tank"]?.value, 10);
});

