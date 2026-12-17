import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  normalizeEquipmentCatalog,
  normalizeTemplateLibrary,
  summarizeNode,
  validateFormationTree,
  type FormationDocument,
} from "../src/formations/index.js";
import { digestOf } from "../src/storage/digest.js";
import {
  buildSampleDeployments,
  buildSyntheticUsArmoredDivision,
} from "../src/orbat/sample-division.js";
import {
  getDeploymentStrength,
  getPermanentFormationStrength,
  listIndependentDeployments,
  reattachFormation,
  type DeploymentDocument,
} from "../src/deployment/index.js";
import { buildSampleState } from "../src/orbat/sample-division.js";

const assetsDir = resolve(process.cwd(), "assets");

test("D2 完整师级验收资产可重复生成、规模与层级完整、明确标记 synthetic/estimated", () => {
  const generated = buildSyntheticUsArmoredDivision({ assetsDir });
  const asset = JSON.parse(
    readFileSync(resolve(assetsDir, "orbat/us-3ad-synthetic/formation.json"), "utf8"),
  ) as FormationDocument;
  assert.equal(asset.schemaVersion, 2);
  assert.deepEqual(digestOf(asset), digestOf(generated.document), "提交的资产与生成脚本一致");
  validateFormationTree(asset);
  assert.equal(asset.nodes.length >= 400, true);
  const summary = summarizeNode(asset, asset.root_id);
  assert.equal(summary.personnel.complete, true);
  assert.equal(summary.personnel.total >= 6000, true);
  assert.equal(summary.personnel.total, asset.ideal ? summarizeNode(asset.ideal, asset.root_id).personnel.total : 0);
  const byEchelon: Record<string, number> = {};
  const branches = new Set<string>();
  for (const node of asset.nodes) {
    byEchelon[node.echelon ?? "none"] = (byEchelon[node.echelon ?? "none"] ?? 0) + 1;
    if (node.branch) branches.add(node.branch);
    assert.equal(node.source?.kind, "synthetic");
    assert.equal(node.side, "blue");
    assert.equal(node.system, "us-army");
  }
  assert.equal(byEchelon.division, 1);
  assert.equal((byEchelon.brigade ?? 0) >= 5, true);
  assert.equal((byEchelon.battalion ?? 0) >= 15, true);
  assert.equal((byEchelon.company ?? 0) >= 50, true);
  assert.equal((byEchelon.platoon ?? 0) >= 250, true);
  for (const branch of [
    "armor",
    "mechanizedInfantry",
    "artillery",
    "recon",
    "armoredRecon",
    "airDefense",
    "engineer",
    "signal",
    "logistics",
    "maintenance",
    "medical",
    "headquarters",
  ]) {
    assert.equal(branches.has(branch), true, branch);
  }
  // 叶子节点细化到排/分队，并带直属人员与装备。
  const leaves = asset.nodes.filter(
    (node) => !asset.nodes.some((candidate) => candidate.parent_id === node.id),
  );
  assert.equal(leaves.length > 200, true);
  assert.equal(
    leaves.every((node) => ["platoon", "section"].includes(node.echelon ?? "")),
    true,
  );
  assert.equal(
    leaves.every((node) => node.direct.personnel.value !== undefined && node.direct.personnel.value > 0),
    true,
  );
  assert.equal(
    leaves.filter((node) => Object.keys(node.direct.equipment ?? {}).length > 0).length > 150,
    true,
  );
  // 数量状态为估算，来源可追溯；标准对照树存在。
  assert.equal(
    asset.nodes.every((node) => node.direct.personnel.status === "estimated"),
    true,
  );
  assert.equal(asset.metadata?.synthetic, true);
  assert.match(String(asset.metadata?.notice), /合成/);
  assert.match(String(asset.metadata?.notice), /不代表真实/);
  assert.ok(asset.ideal);
  assert.equal(asset.ideal!.nodes.length, asset.nodes.length);
  assert.equal(asset.ideal!.nodes.every((node) => node.source?.kind === "standard"), true);
  // 目录和模板摘要与资产引用一致。
  const catalog = normalizeEquipmentCatalog(
    JSON.parse(readFileSync(resolve(assetsDir, "orbat/equipment-catalog.json"), "utf8")),
  );
  const templates = normalizeTemplateLibrary(
    JSON.parse(readFileSync(resolve(assetsDir, "orbat/templates/us-army-1980.json"), "utf8")),
  );
  assert.equal(asset.equipmentCatalogRef?.digest, digestOf(catalog));
  assert.equal(asset.templatesRef?.[0]?.digest, digestOf(templates));
  const usedEquipment = new Set(
    asset.nodes.flatMap((node) => Object.keys(node.direct.equipment ?? {})),
  );
  for (const key of usedEquipment) assert.equal(Object.prototype.hasOwnProperty.call(catalog.equip, key), true, key);
});

test("D2 验收部署样例：整师集中/旅/营独立部署去重与归建恢复", () => {
  const generated = buildSyntheticUsArmoredDivision({ assetsDir });
  const document = generated.document;
  const deployments = JSON.parse(
    readFileSync(resolve(assetsDir, "orbat/us-3ad-synthetic/deployments.json"), "utf8"),
  ) as DeploymentDocument;
  assert.deepEqual(deployments, buildSampleDeployments(document));
  const state = buildSampleState({ document, deployments });
  assert.equal(state.deployments?.entities.length, 3);
  const full = getPermanentFormationStrength(state, document.root_id);
  const entities = listIndependentDeployments(state);
  assert.deepEqual(entities.map((entity) => entity.id).sort(), [
    "blue-3ad-2bde",
    "blue-3ad-3bde-1bn",
    "blue-3ad-main",
  ]);
  const strengths = entities.map((entity) => getDeploymentStrength(state, entity.id));
  assert.equal(strengths.reduce((sum, item) => sum + item.personnel.total, 0), full.personnel.total);
  const main = getDeploymentStrength(state, "blue-3ad-main");
  assert.equal(main.includedNodeIds.includes("us-3ad-2bde"), false);
  assert.equal(main.includedNodeIds.includes("us-3ad-3bde-1bn"), false);
  assert.equal(main.includedNodeIds.includes("us-3ad-2bde-3bn"), false);
  assert.equal(state.units?.["blue-3ad-main"]?.personnel, main.personnel.total);
  assert.equal(state.units?.["blue-3ad-main"]?.losses.personnel, 0);
  const reattached = reattachFormation(state, "blue-3ad-2bde");
  assert.equal(
    getDeploymentStrength(reattached, "blue-3ad-main").personnel.total,
    main.personnel.total + getDeploymentStrength(state, "blue-3ad-2bde").personnel.total,
  );
  assert.equal(listIndependentDeployments(reattached).length, 2);
});
