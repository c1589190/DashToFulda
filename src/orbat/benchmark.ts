import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { normalizeEquipmentCatalog } from "../formations/equipment.js";
import { normalizeTemplateLibrary } from "../formations/templates.js";
import { summarizeNode } from "../formations/summary.js";
import type { FormationDocument } from "../formations/model.js";
import type { DeploymentDocument } from "../deployment/types.js";
import { buildOrbatViewData } from "./view-data.js";
import { listenOrbatViewerServer } from "./viewer-server.js";
import { measureBrowserOrbat } from "./benchmark-browser.js";

function measure<T>(fn: () => T, rounds = 5): { result: T; averageMs: number; minMs: number; maxMs: number } {
  const times: number[] = [];
  let result!: T;
  for (let i = 0; i < rounds; i += 1) {
    const started = performance.now();
    result = fn();
    times.push(performance.now() - started);
  }
  return {
    result,
    averageMs: times.reduce((sum, value) => sum + value, 0) / times.length,
    minMs: Math.min(...times),
    maxMs: Math.max(...times),
  };
}

async function main(): Promise<void> {
  const root = process.cwd();
  const assetsDir = resolve(root, "assets");
  const formationPath = resolve(assetsDir, "orbat/us-3ad-synthetic/formation.json");
  const deploymentsPath = resolve(assetsDir, "orbat/us-3ad-synthetic/deployments.json");
  const catalog = normalizeEquipmentCatalog(
    JSON.parse(readFileSync(resolve(assetsDir, "orbat/equipment-catalog.json"), "utf8")),
  );
  const templates = normalizeTemplateLibrary(
    JSON.parse(readFileSync(resolve(assetsDir, "orbat/templates/us-army-1980.json"), "utf8")),
  );
  const document = JSON.parse(readFileSync(formationPath, "utf8")) as FormationDocument;
  const deployments = JSON.parse(readFileSync(deploymentsPath, "utf8")) as DeploymentDocument;
  const documentBytes = statSync(formationPath).size;
  const compactBytes = Buffer.byteLength(JSON.stringify(document), "utf8");
  const summaryRun = measure(() => summarizeNode(document, document.root_id, { catalog }), 10);
  const viewRun = measure(
    () =>
      buildOrbatViewData(document, {
        catalog,
        state: { formations: document, deployments },
      }),
    5,
  );
  const view = viewRun.result;
  const byEchelon: Record<string, number> = {};
  for (const node of document.nodes) {
    byEchelon[node.echelon ?? "unknown"] = (byEchelon[node.echelon ?? "unknown"] ?? 0) + 1;
  }
  const equipmentEntries = document.nodes.reduce(
    (sum, node) => sum + Object.keys(node.direct.equipment ?? {}).length,
    0,
  );
  const baseReport = {
    measuredAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: platform(),
      release: release(),
      cpu: cpus()[0]?.model ?? "unknown",
      cpuCount: cpus().length,
      totalMemoryBytes: totalmem(),
      chromium: null as string | null,
    },
    sample: {
      documentId: document.documentId,
      source: "assets/orbat/us-3ad-synthetic/formation.json",
      synthetic: true,
      nodes: document.nodes.length,
      idealNodes: document.ideal?.nodes.length ?? 0,
      byEchelon,
      maxDepth: 4,
      equipmentEntries,
      equipmentKinds: Object.keys(summaryRun.result.equipment).length,
      equipmentTotal: Object.values(summaryRun.result.equipment).reduce((sum, item) => sum + item.total, 0),
      personnel: summaryRun.result.personnel.total,
      personnelComplete: summaryRun.result.personnel.complete,
      catalogItems: Object.keys(catalog.equip).length,
      templateCount: Object.keys(templates.templates).length,
      documentBytes,
      documentCompactBytes: compactBytes,
      viewDataBytes: Buffer.byteLength(JSON.stringify(view), "utf8"),
      viewSymbolCacheEntries: Object.keys(view.symbols).length,
    },
    timing: {
      fullSummary: {
        averageMs: summaryRun.averageMs,
        minMs: summaryRun.minMs,
        maxMs: summaryRun.maxMs,
        rounds: 10,
      },
      buildOrbatViewData: {
        averageMs: viewRun.averageMs,
        minMs: viewRun.minMs,
        maxMs: viewRun.maxMs,
        rounds: 5,
      },
    },
    browser: null as unknown,
    browserNote: "",
  };
  let browserMetrics: unknown = null;
  try {
    const running = await listenOrbatViewerServer({ assetsDir, port: 0 });
    try {
      browserMetrics = await measureBrowserOrbat(running.url);
      const browser = browserMetrics as { chromiumVersion: string | null };
      baseReport.environment.chromium = browser.chromiumVersion;
    } finally {
      await running.close();
    }
  } catch (error) {
    baseReport.browserNote = `浏览器测量跳过：${error instanceof Error ? error.message : String(error)}`;
  }
  baseReport.browser = browserMetrics;
  const output = JSON.stringify(baseReport, null, 2);
  const outDir = resolve(root, ".runtime/orbat");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, "benchmark.json"), `${output}\n`);
  process.stdout.write(`${output}\n`);
}

main().catch((error: unknown) => {
  console.error("ORBAT 性能测量失败：", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
