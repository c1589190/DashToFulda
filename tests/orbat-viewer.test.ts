import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildOrbatViewData,
  type OrbatViewData,
} from "../src/orbat/view-data.js";
import {
  buildSidcForNode,
  renderMilitarySymbol,
  renderMilitarySymbolSvg,
  clearSymbolCache,
} from "../src/orbat/symbols.js";
import { buildSampleOrbatViewData, listenOrbatViewerServer } from "../src/orbat/viewer-server.js";
import { buildSyntheticUsArmoredDivision, buildSampleState } from "../src/orbat/sample-division.js";
import { normalizeEquipmentCatalog } from "../src/formations/index.js";
import type { FormationDocument, FormationNode } from "../src/formations/index.js";
import { Logger } from "../src/logging/index.js";
import { MemorySink, makeTempDir } from "./helpers.js";

const assetsDir = resolve(process.cwd(), "assets");

function makeNode(branch: string, echelon: string, side: "blue" | "red" = "blue"): FormationNode {
  return {
    id: "n",
    parent_id: null,
    name: "测试节点",
    side,
    echelon: echelon as FormationNode["echelon"],
    branch,
    type: branch,
    direct: { personnel: { status: "known", value: 10 }, equipment: {} },
  };
}

test("C2 军事符号：兵种 SIDC、级别标记、阵营配色、缓存与回退", () => {
  clearSymbolCache();
  const cases: Array<[string, string, string]> = [
    ["armor", "division", "SFGPUCA----I---"],
    ["mechanizedInfantry", "brigade", "SFGPUCII---H---"],
    ["armoredRecon", "battalion", "SFGPUCRV---F---"],
    ["recon", "company", "SFGPUCR----E---"],
    ["artillery", "platoon", "SFGPUCF----D---"],
    ["airDefense", "squad", "SFGPUCD----B---"],
    ["engineer", "company", "SFGPUCE----E---"],
    ["signal", "company", "SFGPUUS----E---"],
    ["logistics", "battalion", "SFGPUSS----F---"],
    ["transport", "company", "SFGPUST----E---"],
    ["maintenance", "company", "SFGPUSS----E---"],
    ["medical", "company", "SFGPUSM----E---"],
    ["headquarters", "army", "SFGPUHQ----K---"],
    ["infantry", "armyGroup", "SFGPUCI----L---"],
  ];
  for (const [branch, echelon, expected] of cases) {
    const node = makeNode(branch, echelon);
    const resolved = buildSidcForNode(node);
    assert.equal(resolved.sidc, expected, `${branch}/${echelon}`);
    const rendered = renderMilitarySymbol(node);
    assert.equal(rendered.sidc, expected);
    assert.equal(rendered.fallback, undefined);
    assert.equal(rendered.inner.includes("<path"), true);
    assert.ok(rendered.viewBox.split(" ").length === 4);
    const svg = renderMilitarySymbolSvg(node, { width: 72, height: 64 });
    assert.equal(svg.startsWith("<svg"), true);
    assert.equal(svg.includes('viewBox="'), true);
  }
  // 阵营配色不同但符号相同。
  const blue = renderMilitarySymbol(makeNode("armor", "division", "blue"));
  const red = renderMilitarySymbol(makeNode("armor", "division", "red"));
  assert.notEqual(blue.key, red.key);
  assert.equal(blue.inner.includes("#21456b"), true);
  assert.equal(red.inner.includes("#7b3030"), true);
  // 缓存命中对象相同。
  assert.equal(renderMilitarySymbol(makeNode("armor", "division", "blue")), blue);
  // 未知兵种与非法 SIDC 有明确回退。
  const unknown = renderMilitarySymbol(makeNode("unknownType", "platoon"));
  assert.equal(unknown.sidc, null);
  assert.equal(unknown.fallback, "UNKNOWN_BRANCH");
  assert.equal(unknown.inner.includes(">?<"), true);
  const badSidc = renderMilitarySymbol({ ...makeNode("armor", "platoon"), symbol: { sidc: "BAD" } });
  assert.equal(badSidc.fallback, "INVALID_SIDC");
  // 自定义合法 SIDC 保留并写入级别码。
  const custom = buildSidcForNode({
    ...makeNode("infantry", "brigade"),
    symbol: { sidc: "SFGPUCI----E---" },
  });
  assert.equal(custom.sidc, "SFGPUCI----H---");
});

test("C1 buildOrbatViewData 提供直属/永久/当前/标准汇总、部署信息与符号缓存", () => {
  const assets = resolve(assetsDir);
  const built = buildSyntheticUsArmoredDivision({ assetsDir: assets });
  const document = built.document;
  const catalog = normalizeEquipmentCatalog(
    JSON.parse(readFileSync(resolve(assets, "orbat/equipment-catalog.json"), "utf8")),
  );
  const state = buildSampleState({ document });
  const data: OrbatViewData = buildOrbatViewData(document, { catalog, state });
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.documentId, "us-3ad-synthetic-1980");
  assert.equal(data.rootId, document.root_id);
  assert.equal(data.synthetic, true);
  assert.match(data.notice ?? "", /合成/);
  assert.equal(data.meta.nodeCount, document.nodes.length);
  assert.equal(data.meta.maxDepth, 4);
  assert.equal(Object.keys(data.nodes).length, document.nodes.length);
  assert.equal(data.meta.byEchelon.division, 1);
  assert.equal(data.meta.byEchelon.platoon >= 250, true);
  const root = data.nodes[data.rootId]!;
  assert.equal(root.echelon.label, "师");
  assert.equal(root.echelon.symbol, "XX");
  assert.equal(root.name.includes("第3装甲师"), true);
  assert.equal(root.direct.personnel.total, 24);
  assert.equal(root.permanent.personnel.total, 6704);
  assert.equal(root.operational.personnel.total, 5048);
  assert.equal(root.standard?.personnel.total, 6704);
  assert.equal(root.deployment?.id, "blue-3ad-main");
  assert.equal(root.deployment?.isHeadquarters, true);
  assert.equal(root.deployment?.inherited, false);
  assert.equal(root.direct.equipment["m577-command"]?.name, "M577 装甲指挥车");

  const tankCompany = data.nodes["us-3ad-1bde-1bn-a"]!;
  assert.equal(tankCompany.echelon.label, "连");
  assert.equal(tankCompany.direct.personnel.total, 0);
  assert.equal(tankCompany.permanent.personnel.total, 56);
  assert.equal(tankCompany.operational.personnel.total, 56);
  assert.equal(tankCompany.permanent.equipment["m1-tank"]?.total, 14);
  assert.equal(tankCompany.standard?.personnel.total, 56);
  assert.equal(tankCompany.templateId, "us-tank-company");
  assert.equal(tankCompany.childIds.length, 4);
  assert.equal(data.nodes["us-3ad-2bde"]?.deployment?.id, "blue-3ad-2bde");
  assert.equal(data.nodes["us-3ad-2bde-3bn"]?.deployment?.inherited, true);
  assert.equal(data.nodes["us-3ad-3bde-1bn"]?.deployment?.id, "blue-3ad-3bde-1bn");
  assert.equal(data.nodes["us-3ad-2bde"]?.side, "blue");
  // 所有节点都有符号缓存引用。
  for (const node of Object.values(data.nodes)) {
    assert.ok(data.symbols[node.symbolKey], node.id);
    assert.equal(node.sidc?.length ?? 0, 15);
  }
  // 视图数据不携带私令或完整历史。
  const serialized = JSON.stringify(data);
  assert.equal(serialized.includes("PRIVATE_"), false);
  assert.equal(serialized.includes("frozenOrders"), false);
  assert.equal(serialized.includes("refereeInput"), false);
});

test("C4 独立验收服务提供离线资源、视图数据与错误诊断", async () => {
  const running = await listenOrbatViewerServer({ assetsDir, port: 0 });
  try {
    const html = await fetch(running.url).then((response) => response.text());
    assert.equal(html.includes('id="orbat-view"'), true);
    assert.equal(html.includes("http://"), false);
    assert.equal(html.includes("https://"), false);
    for (const path of [
      "/style.css",
      "/app.js",
      "/details.js",
      "/orbat/orbat-view.js",
      "/orbat/orbat-view-model.js",
      "/orbat/orbat-view-render.js",
      "/orbat/orbat-view-interactions.js",
    ]) {
      const response = await fetch(`${running.url.replace(/\/$/, "")}${path}`);
      assert.equal(response.status, 200, path);
      const text = await response.text();
      assert.equal(text.includes("https://"), false, path);
    }
    const response = await fetch(`${running.url}api/orbat`);
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.equal(text.includes("PRIVATE_"), false);
    const data = JSON.parse(text) as OrbatViewData;
    assert.equal(data.meta.nodeCount, 426);
    assert.equal(Object.keys(data.nodes).length, 426);
    assert.equal(Object.keys(data.symbols).length <= 60, true);
    const traversal = await fetch(`${running.url.replace(/\/$/, "")}/..%2fpackage.json`);
    assert.equal(traversal.status, 404);
    const post = await fetch(`${running.url}api/orbat`, { method: "POST" });
    assert.equal(post.status, 405);
  } finally {
    await running.close();
  }
  // 构建失败记录 orbat.render_failed 诊断。
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  assert.throws(() => buildSampleOrbatViewData({ assetsDir, formationPath: resolve(makeTempDir("missing-orbat"), "none.json"), logger }));
  const failed = sink.records.find((record) => record.event === "orbat.render_failed");
  assert.ok(failed);
  assert.equal(failed.errorCode, "VIEW_DATA_BUILD_FAILED");
  assert.equal(failed.result, "failed");
  assert.equal(typeof failed.durationMs, "number");
  // 符号回退记录 render_failed 诊断。
  const fallbackDoc = {
    root_id: "r",
    nodes: [
      {
        id: "r",
        parent_id: null,
        name: "未知兵种单位",
        side: "blue" as const,
        echelon: "company" as const,
        branch: "mystery",
        direct: { personnel: { status: "known" as const, value: 1 }, equipment: {} },
      },
    ],
  } as FormationDocument;
  const sink2 = new MemorySink();
  const logger2 = new Logger({ sink: sink2, level: "info" });
  const view = buildOrbatViewData(fallbackDoc, { logger: logger2 });
  assert.equal(view.nodes.r?.symbolFallback, "UNKNOWN_BRANCH");
  assert.equal(sink2.records.some((record) => record.event === "orbat.render_failed" && record.errorCode === "SYMBOL_RENDER_FAILED"), true);
});
