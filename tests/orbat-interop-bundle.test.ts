import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  normalizeEquipmentCatalog,
  normalizeTemplateLibrary,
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

test("D1 mil-bundle 多文档、装备库与模板往返", () => {
  const { document } = buildSyntheticUsArmoredDivision({ assetsDir });
  const second: FormationDocument = {
    schemaVersion: 2,
    documentId: "second-doc",
    root_id: "s-root",
    metadata: { title: "第二份编制" },
    nodes: [
      {
        id: "s-root",
        parent_id: null,
        name: "第二营",
        side: "red",
        system: "soviet-army",
        country: "USSR",
        echelon: "battalion",
        branch: "armor",
        type: "armor",
        direct: {
          personnel: { status: "estimated", value: 30 },
          equipment: { "t-80-tank": { status: "estimated", value: 10 } },
        },
      },
    ],
  };
  const exported = exportOrbat([document, second], "mil-bundle", {
    catalog,
    templates,
    name: "多文档验收",
  });
  const payload = exported.payload as Record<string, unknown>;
  assert.equal(payload.kind, "mil-bundle");
  assert.equal(Object.keys(payload.saves as Record<string, unknown>).length, 2);
  assert.equal(Object.keys(payload.equip as Record<string, unknown>).length, Object.keys(catalog.equip).length);
  assert.equal(exported.lossReport.some((item) => item.code === "equipment-aliases"), true);
  const imported = importOrbatPayload(payload, {});
  assert.equal(imported.format, "mil-bundle");
  assert.equal(imported.documents.length, 2);
  const first = imported.documents.find((item) => item.document.documentId === "us-3ad-synthetic-1980")!;
  const other = imported.documents.find((item) => item.document.documentId === "second-doc")!;
  assert.ok(first && other);
  assert.equal(first.document.nodes.length, document.nodes.length);
  assert.equal(first.document.ideal?.nodes.length, document.ideal?.nodes.length);
  assert.equal(other.document.nodes[0]!.side, "red");
  assert.equal(other.document.nodes[0]!.direct.equipment?.["t-80-tank"]?.status, "estimated");
  assert.equal(other.document.nodes[0]!.direct.equipment?.["t-80-tank"]?.value, 10);
  assert.equal(imported.catalog?.equip["m1-tank"]?.aliases?.includes("M1 Abrams"), true);
  assert.equal(imported.templates?.templates["us-artillery-battery"]?.tree.nodes.length, 4);
});

test("D1 导入导出日志记录 imported/validated 且不泄露私令文本", () => {
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const raw = {
    name: "日志测试营",
    type: "armor",
    echelon: "battalion",
    personnel: 12,
    equipment: [{ name: "M1 Abrams", count: 2 }],
    remark: "PRIVATE_ORDER_FIELD",
    children: [],
  };
  const imported = importOrbatPayload(raw, { side: "blue", logger, name: "日志测试" });
  assert.ok(imported.documents.length === 1);
  assert.equal(sink.records.some((record) => record.event === "formation.imported"), true);
  assert.equal(sink.records.some((record) => record.event === "formation.validated"), true);
  assert.equal(JSON.stringify(sink.records).includes("PRIVATE_ORDER_FIELD"), false);
});

test("D1 兼容 WorldSimulator 风格 orbat-native-v1 嵌套树", () => {
  const payload = {
    format: "orbat-native-v1",
    documentId: "ws-doc",
    root: {
      nodeId: "root",
      name: "旧式营",
      personnel: { status: "known", value: 12, source: "册" },
      equipment: {
        coverage: "complete",
        evidence: { status: "known", source: "册" },
        items: [
          { itemId: "t-80-tank", name: "T-80", quantity: { status: "known", value: 3 } },
        ],
      },
      children: [
        {
          nodeId: "child",
          name: "旧式连",
          personnel: { status: "estimated", value: 8 },
          equipment: { coverage: "unknown", items: [] },
        },
      ],
    },
  };
  const imported = importOrbatPayload(payload, { side: "red", system: "soviet-army", country: "USSR" });
  assert.equal(imported.format, "nested-native");
  const document = imported.documents[0]!.document;
  assert.equal(document.nodes.length, 2);
  assert.equal(document.nodes.find((node) => node.id === "root")?.direct.personnel.value, 12);
  assert.equal(document.nodes.find((node) => node.id === "child")?.direct.personnel.status, "estimated");
  assert.equal(document.nodes.find((node) => node.id === "root")?.direct.equipment?.["t-80-tank"]?.value, 3);
});
