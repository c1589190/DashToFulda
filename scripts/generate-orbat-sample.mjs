import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildSyntheticUsArmoredDivision, buildSampleDeployments } from "../dist/src/orbat/sample-division.js";
import { summarizeNode } from "../dist/src/formations/summary.js";

const root = process.cwd();
const outDir = resolve(root, "assets/orbat/us-3ad-synthetic");
mkdirSync(outDir, { recursive: true });
const { document, catalog } = buildSyntheticUsArmoredDivision({ assetsDir: resolve(root, "assets") });
writeFileSync(resolve(outDir, "formation.json"), JSON.stringify(document, null, 2) + "\n");
writeFileSync(resolve(outDir, "deployments.json"), JSON.stringify(buildSampleDeployments(document), null, 2) + "\n");
const summary = summarizeNode(document, document.root_id);
const depthOf = (nodeId) => {
  let depth = 0;
  let cursor = document.nodes.find((node) => node.id === nodeId);
  while (cursor && cursor.parent_id) {
    depth += 1;
    cursor = document.nodes.find((node) => node.id === cursor.parent_id);
  }
  return depth;
};
const maxDepth = Math.max(...document.nodes.map((node) => depthOf(node.id)));
const byEchelon = {};
for (const node of document.nodes) byEchelon[node.echelon ?? "unknown"] = (byEchelon[node.echelon ?? "unknown"] ?? 0) + 1;
const equipmentEntries = document.nodes.reduce((sum, node) => sum + Object.keys(node.direct.equipment ?? {}).length, 0);
const meta = {
  documentId: document.documentId,
  synthetic: true,
  notice: document.metadata?.notice,
  nodes: document.nodes.length,
  idealNodes: document.ideal?.nodes.length ?? 0,
  maxDepth,
  byEchelon,
  equipmentEntries,
  equipmentCatalogItems: Object.keys(catalog.equip).length,
  personnel: summary.personnel.total,
  personnelComplete: summary.personnel.complete,
  equipmentKinds: Object.keys(summary.equipment).length,
  equipmentTotal: Object.values(summary.equipment).reduce((sum, item) => sum + item.total, 0),
  generation: "npm run orbat:sample (scripts/generate-orbat-sample.mjs)",
};
writeFileSync(resolve(outDir, "summary.json"), JSON.stringify(meta, null, 2) + "\n");
console.log(JSON.stringify(meta, null, 2));
