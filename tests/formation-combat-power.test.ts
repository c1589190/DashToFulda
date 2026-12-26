import assert from "node:assert/strict";
import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { directCombatContribution } from "../src/formations/combat-contribution.js";
import { defineFormationCombat } from "../src/formations/combat-definition.js";
import { withFormationIndex } from '../src/formations/validate.js';
import { normalizeEquipmentCatalog } from "../src/formations/equipment.js";
import { writeStateResources } from "../src/storage/resources.js";
import { addTrainedPersonnel, resolveFormationTraining } from "../src/formations/combat-training.js";
import type { FormationDocument, FormationNode, FormationTree } from "../src/formations/model.js";
import { changeCombatPowerRuling } from "../src/deployment/combat-power-ruling.js";
import { formationCombatView, readFormationCombatView } from "../src/deployment/combat-power.js";
import { applyLoss } from "../src/deployment/ledger.js";
import { reattachFormation } from "../src/deployment/state-ops.js";
import type { DeploymentStateView } from "../src/deployment/types.js";
import { applyArmorMatch } from "../src/simulation/armor-match.js";
import { digestOf } from "../src/storage/digest.js";
import { loadCombatManifest, writeCombatManifest } from "../src/storage/combat-resources.js";
import { makeTempDir } from "./helpers.js";
import { combatSelectionSchema } from "../src/model/combat-rules.js";

const selection = combatSelectionSchema.parse(JSON.parse(readFileSync("tests/fixtures/combat-power.json", "utf8")));
const definitions = defineFormationCombat(selection.components[0]!.value, selection.components[1]!.value);
const known = (value: number) => ({ status: "known" as const, value });
function platoon(id: string, parent_id: string | null, personnel: number, vehicles: number, teams: number): FormationNode {
  return { id, parent_id, side: "blue", type: "mechanizedInfantry", direct: {
    personnel: known(personnel), equipment: { "demo-ifv": known(vehicles), "demo-at-team": known(teams), "demo-round": known(120) },
  } };
}
const displayVector = (values: object) => Object.values(values).map(n => Number(n.toFixed(5)));

test("合成排只计直属乘员和步兵；武器组不重复占用人员或计为额外步兵", () => {
  const unit = platoon("p", null, 32, 4, 2);
  const training = resolveFormationTraining({ root_id: "p", nodes: [unit] }, definitions.defaultTraining).get("p")!;
  const result = directCombatContribution(unit, definitions, { training });
  assert.equal(result.crew, 12);
  assert.equal(result.dismounted, 20);
  assert.equal(result.transportCapacity, 24);
  assert.deepEqual(displayVector(result.basePower!), [38, 30, 0, 0, 28, 24]);
  assert.deepEqual(displayVector(result.trainedPower!), [103.36, 81.6, 0, 0, 76.16, 65.28]);
  assert.equal(result.equipment.find(row => row.equipmentId === "demo-round")?.operable, 0);
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(result.armorGroups, [{ equipmentId: "demo-ifv", armor: 3, quantity: 4 }]);
  assert.deepEqual(result.penetrationGroups.map(group => [group.penetration, Number(group.power.toFixed(5))]), [[8, 38.08], [7.5, 65.28]]);
});

test("完整编制继承与组织换装独立，缺员优先配装但不改库存", () => {
  const a = { ...platoon("a", null, 0, 0, 0), training: { level: 2, progress: 35 } };
  const b = { ...platoon("b", "a", 0, 0, 0), training: { level: 3, progress: 12 } };
  const c = platoon("c", "b", 20, 10, 0);
  const tree: FormationTree = { root_id: "a", nodes: [a, b, c] };
  const training = resolveFormationTraining(tree, definitions.defaultTraining).get("c")!;
  assert.deepEqual(training, { grade: b.training, multiplier: 3.12, source: "ancestor", sourceNodeId: "b" });
  const result = directCombatContribution(c, definitions, { training });
  assert.deepEqual(result.equipment.find(row => row.equipmentId === "demo-ifv"), {
    equipmentId: "demo-ifv", inventory: 10, operable: 6, operators: 18, weaponTeam: false,
  });
  assert.equal(result.dismounted, 2);
  c.direct.equipment!["demo-ifv"] = known(1);
  assert.equal(resolveFormationTraining(tree).get("c")?.multiplier, 3.12);
  const replacement = { personnel: 7, training: { level: 1, progress: 35 }, basis: "合成补员批次" };
  const after = addTrainedPersonnel(tree, "c", replacement);
  const mixed = resolveFormationTraining(after).get("c")!;
  assert.equal(mixed.source, "replacements");
  assert.ok(Math.abs(mixed.multiplier - (20 * 3.12 + 7 * 1.35) / 27) < 1e-12);
  assert.equal(after.nodes[2]?.direct.personnel.value, 27);
  assert.equal(tree.nodes[2]?.direct.personnel.value, 20);
  assert.deepEqual(after.nodes[2]?.direct.equipment, c.direct.equipment);
});

test("优先编组与未知余额：同一人不能同时操作两套装备，无资料不补零", () => {
  const unit = platoon("p", null, 6, 2, 2);
  const training = resolveFormationTraining({ root_id: "p", nodes: [unit] }, definitions.defaultTraining).get("p")!;
  const output = directCombatContribution(unit, definitions, { training, equipmentPriority: ["demo-at-team", "demo-ifv"] });
  assert.equal(output.equipment.find(row => row.equipmentId === "demo-at-team")?.operable, 2);
  assert.equal(output.equipment.find(row => row.equipmentId === "demo-ifv")?.operable, 0);
  assert.equal(output.dismounted, 6);
  unit.direct.personnel = { status: "unknown" };
  const missing = directCombatContribution(unit, definitions, { training });
  assert.equal(missing.trainedPower, undefined);
  assert.ok(missing.gaps.some(gap => gap.code === "UNKNOWN_QUANTITY" && gap.item === "personnel"));
});

function division(): DeploymentStateView & { formations: FormationDocument } {
  const root = { ...platoon("d", null, 0, 0, 0), training: { level: 2, progress: 72 } };
  const nodes: FormationNode[] = [root];
  for (const b of ["a", "b", "c"]) {
    nodes.push(platoon(b, "d", 0, 0, 0));
    for (let i = 1; i <= 9; i++) nodes.push(platoon(`${b}${i}`, b, 32, 4, 2));
  }
  return { formations: { root_id: "d", nodes, ideal: { root_id: "d", nodes: structuredClone(nodes) } }, deployments: {
    schemaVersion: 1,
    entities: [
      { id: "main", formationNodeId: "d", kind: "formation", side: "blue", name: "合成主力", location: { lat: 0, lon: 0 } },
      { id: "detached", formationNodeId: "b", kind: "detachment", side: "blue", name: "合成分遣", location: { lat: 0, lon: 1 } },
    ],
  } };
}

test("实际部署按直属来源去重，独立旅 18+9，归建及已知战损不改满编", () => {
  const state = division();
  const view = (id: string, scope: "permanent" | "deployed" | "ideal") =>
    formationCombatView(state, id, definitions, { scope });
  const count = (rows: ReturnType<typeof view>["contributions"]) => rows.filter(row => row.personnel).length;
  const main = view("main", "deployed");
  const detached = view("detached", "deployed");
  const permanent = view("d", "permanent");
  assert.deepEqual([count(main.contributions), count(detached.contributions), count(permanent.contributions)], [18, 9, 27]);
  assert.deepEqual(displayVector(main.trainedPower!), [1860.48, 1468.8, 0, 0, 1370.88, 1175.04]);
  assert.deepEqual(displayVector(detached.trainedPower!), [930.24, 734.4, 0, 0, 685.44, 587.52]);
  const damaged = applyLoss(state, { formationNodeId: "b1", personnel: 6, equipment: { "demo-ifv": 1, "demo-at-team": 1 } }).state;
  assert.deepEqual(displayVector(formationCombatView(damaged, "b1", definitions, { scope: "deployed" }).trainedPower!),
    [68, 63.92, 0, 0, 58.208, 48.416]);
  const joined = reattachFormation(damaged, "detached");
  const totals = formationCombatView(joined, "main", definitions, { scope: "deployed" });
  assert.equal(count(totals.contributions), 27);
  assert.equal(Number(totals.trainedPower!.antiArmor.toFixed(2)), 2755.36);
  assert.equal(Number(formationCombatView(joined, "d", definitions, { scope: "ideal" }).trainedPower!.antiArmor.toFixed(2)), 2790.72);
});

test("锁定剧本目录将装备别名解析为同一直属余额与战力；缺失资源不静默猜测", () => {
  const saveDir = makeTempDir("locked-r2-equipment-catalog");
  const state = { ...division(), combatRules: writeCombatManifest(saveDir, selection) };
  const power = (id: string) => readFormationCombatView(saveDir, state, id, { scope: "deployed" });
  const expected = power("detached").trainedPower;
  const stock = state.formations.nodes.find(row => row.id === "b1")!.direct.equipment!;
  stock["Demo vehicle"] = stock["demo-ifv"]!;
  delete stock["demo-ifv"];
  assert.equal(power("detached").trainedPower, undefined);
  const catalog = normalizeEquipmentCatalog({ equip: { "demo-ifv": { name: "Demo vehicle" } } });
  const digest = writeStateResources(saveDir, { catalog }).catalogDigest!;
  state.formations.equipmentCatalogRef = { id: "synthetic-catalog", version: 1, digest };
  assert.deepEqual(power("detached").trainedPower, expected);
  assert.equal(stock["Demo vehicle"]?.value, 4);
  unlinkSync(join(saveDir, "resources", "catalog", `${digest}.json`));
  assert.throws(() => power("detached"));
});

test('同次只读核算区分缺省训练，裁剪结果不污染后续查询，写入后重取训练', () => {
  const state = division();
  for (const n of state.formations.nodes) delete n.training;
  const query = (level: number) => formationCombatView(state, 'b1', { ...definitions, defaultTraining: { level, progress: 0 } }, { scope: 'deployed' }).contributions[0]!.training!;
  withFormationIndex(state.formations, () => {
    const first = query(2);
    first.multiplier = 0;
    assert.equal(query(2).multiplier, 2);
    assert.equal(query(3).multiplier, 3);
  });
  state.formations.nodes.find(n => n.id === 'b1')!.training = { level: 1, progress: 35 };
  assert.equal(query(3).multiplier, 1.35);
});

test("部署级混合训练损失保持未分配；只读查询既不猜损失归属也不改变原账", () => {
  const state = division();
  state.formations.nodes.find(node => node.id === "b1")!.training = { level: 1, progress: 35 };
  const damaged = applyLoss(state, { deploymentId: "detached", personnel: 6 }).state;
  const before = digestOf(damaged);
  const view = formationCombatView(damaged, "detached", definitions, { scope: "deployed" });
  assert.equal(view.trainedPower, undefined);
  assert.equal(view.contributions.find(node => node.nodeId === "b1")?.training?.multiplier, 1.35);
  assert.ok(view.gaps.some(gap => gap.code === "UNALLOCATED_LOSS" && gap.item === "personnel"));
  const cropped = formationCombatView(damaged, "b1", definitions, { scope: "deployed" });
  assert.equal(cropped.trainedPower, undefined);
  assert.equal(digestOf(damaged), before);
});

test("在完整编制解析后按授权裁剪；缺资源不改账、不猜默认值", () => {
  const dir = makeTempDir("r2-power-view");
  const state = { ...division(), combatRules: writeCombatManifest(dir, selection) };
  const full = readFormationCombatView(dir, state, "main", { scope: "deployed" });
  const clipped = readFormationCombatView(dir, state, "main", { scope: "deployed", visibleNodeIds: new Set(["a1"]) });
  const unit = full.contributions.find(row => row.nodeId === "a1")!;
  assert.deepEqual(clipped.trainedPower, unit.trainedPower);
  assert.deepEqual(clipped.contributions.map(row => row.nodeId), ["a1"]);
  assert.equal(clipped.contributions[0]?.training?.sourceNodeId, undefined);
  assert.equal(clipped.contributions[0]?.training?.multiplier, 2.72);
  const before = digestOf(state);
  const ref = loadCombatManifest(dir, state.combatRules).components[0]!;
  unlinkSync(join(dir, ref.path));
  assert.throws(() => readFormationCombatView(dir, state, "main", { scope: "deployed" }), { code: "RULE_RESOURCE_MISSING" });
  assert.equal(digestOf(state), before);
});

test("限期特殊裁定从实际余额复算，规则 85→72，采用 110→72，分支解除互不影响", () => {
  const dir = makeTempDir("r2-power-ruling");
  const selected = structuredClone(selection);
  const personnel = selected.components[1]!.value as { defaultTraining: { level: number; progress: number }; templates: Record<string, { personnelPerUnit: number; vector: Record<string, number> }> };
  personnel.defaultTraining = { level: 1, progress: 0 };
  personnel.templates.mechanizedInfantry!.personnelPerUnit = 1;
  personnel.templates.mechanizedInfantry!.vector.infantry = 1;
  const unit = platoon("u", null, 85, 0, 0);
  const state = { ...division(), hour: 20, combatRules: writeCombatManifest(dir, selected),
    formations: { root_id: "u", nodes: [unit] }, deployments: { schemaVersion: 1 as const, entities: [
      { id: "main", formationNodeId: "u", kind: "formation" as const, side: "blue" as const, name: "合成部署", location: { lat: 0, lon: 0 } },
    ] } };
  const view = (opening: typeof state, clipped = false) => readFormationCombatView(dir, opening, "main", { scope: "deployed",
    ...(clipped ? { visibleNodeIds: new Set(["u"]) } : {}) });
  const stock = digestOf(state.formations);
  changeCombatPowerRuling(state, "main", { untilHour: 28, dimensions: { infantry: { mode: "set", value: 110 } } });
  assert.equal(digestOf(state.formations), stock);
  assert.equal(view(state).powerSelection?.rules.infantry, 85);
  assert.equal(view(state).powerSelection?.adopted.infantry, 110);
  assert.equal(view(state, true).powerSelection, undefined);
  const branch = structuredClone(state);
  changeCombatPowerRuling(branch, "main", null);
  assert.equal(view(branch).powerSelection?.adopted.infantry, 85);
  assert.equal(view(state).powerSelection?.adopted.infantry, 110);
  const damaged = applyLoss({ ...state, hour: 24 }, { formationNodeId: "u", personnel: 13 }).state;
  assert.equal(view(damaged).powerSelection?.rules.infantry, 72);
  assert.equal(view(damaged).powerSelection?.adopted.infantry, 110);
  assert.equal(view({ ...damaged, hour: 28 }).powerSelection?.adopted.infantry, 72);
  const adjusted = structuredClone(damaged);
  changeCombatPowerRuling(adjusted, "main", { dimensions: { infantry: { mode: "add", value: 25 }, defense: { mode: "multiply", value: 2 } } });
  const multi = view(adjusted).powerSelection!;
  assert.equal(multi.adopted.infantry, 97);
  assert.equal(multi.adopted.defense, multi.rules.defense * 2);
  assert.equal(multi.adopted.antiArmor, multi.rules.antiArmor);
});

test("金盾：分组按比例计算 42% / 79%，相等可穿，无装甲不转为步战", () => {
  const vector = { antiArmor: 100, infantry: 12, fireSupport: 3, airDefense: 4, breakthrough: 5, defense: 6 };
  const groups = [{ penetration: 6, power: 60 }, { penetration: 9, power: 40 }];
  const armor = [{ equipmentId: "low", armor: 5, quantity: 30 }, { equipmentId: "high", armor: 8, quantity: 70 }];
  const result = applyArmorMatch(vector, groups, armor);
  assert.equal(result.coverage, 0.42);
  assert.equal(result.retained, 0.79);
  assert.deepEqual(result.output, { ...vector, antiArmor: 79 });
  assert.equal(vector.antiArmor, 100);
  assert.throws(() => applyArmorMatch(result.output, groups, armor), { code: "NEEDS_RULING" });
  assert.equal(applyArmorMatch(vector, groups, [{ ...armor[0]!, armor: 6 }]).coverage, 0);
  assert.equal(applyArmorMatch(vector, groups, [{ ...armor[0]!, armor: 10 }]).output.antiArmor, 50);
  assert.deepEqual(applyArmorMatch(vector, groups, []).output, { ...vector, antiArmor: 0 });
  assert.deepEqual(applyArmorMatch(vector, [...groups].reverse(), [...armor].reverse()), result);
});
