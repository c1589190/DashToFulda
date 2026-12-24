import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { defineFormationCombat, equipmentCombatCoverage, loadFormationCombatDefinitions } from "../src/formations/combat-definition.js";
import { normalizeEquipmentCatalog } from "../src/formations/equipment.js";
import type { FormationTree } from "../src/formations/model.js";
import { combatSelectionSchema } from "../src/model/combat-rules.js";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import { makeTempDir } from "./helpers.js";

function inputs() {
  const selection = combatSelectionSchema.parse(JSON.parse(readFileSync("tests/fixtures/combat-power.json", "utf8")));
  return { selection, equipment: selection.components[0]!.value, personnel: selection.components[1]!.value };
}

test("战力模板按模型权重计算且逐维独立覆盖；显式零不退回模板", () => {
  const { equipment, personnel } = inputs();
  const model = (equipment.models as Record<string, Record<string, unknown>>)["demo-ifv"]!;
  model.weight = 2;
  model.overrides = { antiArmor: 0 };
  const profiles = defineFormationCombat(equipment, personnel);
  const vehicle = profiles.equipment.get("demo-ifv")!;
  assert.deepEqual(vehicle.vector, { antiArmor: 0, infantry: 10, fireSupport: 0, airDefense: 0, breakthrough: 12, defense: 6 });
  assert.equal(vehicle.crew, 3);
  assert.equal(vehicle.armor, 3);
  assert.equal(vehicle.penetration, 7.5);
});

test("缺少量纲和跨类抄用不合法；库存弹药不能改写成战斗贡献", () => {
  for (const patch of [{ measure: "round" }, { template: "unknown" }, { measure: undefined }, { penetration: undefined }]) {
    const { equipment, personnel } = inputs();
    Object.assign((equipment.models as Record<string, object>)["demo-at-team"]!, patch);
    assert.throws(() => defineFormationCombat(equipment, personnel));
  }
  const { equipment, personnel } = inputs();
  Object.assign((equipment.models as Record<string, object>)["demo-round"]!, { overrides: { antiArmor: 7 }, penetration: 8 });
  assert.throws(() => defineFormationCombat(equipment, personnel), { code: "INVALID_COMBAT_DEFINITION" });
  assert.throws(() => defineFormationCombat(inputs().equipment, { ...personnel, defaultTraining: { level: 2, progress: 100 } }));
});

test("按锁定清单解析定义、目录别名和覆盖缺口；零数量不伪造缺件", () => {
  const { selection } = inputs();
  const dir = makeTempDir("combat-definition");
  const definitions = loadFormationCombatDefinitions(dir, writeCombatManifest(dir, selection));
  const tree: FormationTree = { root_id: "p", nodes: [{ id: "p", parent_id: null, direct: {
    personnel: { status: "known", value: 32 },
    equipment: {
      "Demo vehicle": { status: "known", value: 4 },
      "demo-at-team": { status: "ambiguous" },
      "undefined-id": { status: "estimated", value: 2 },
      "legacy-empty": { status: "known", value: 0 },
    },
  } }] };
  const catalog = normalizeEquipmentCatalog({ equip: { "demo-ifv": { name: "Demo vehicle" } } });
  const coverage = equipmentCombatCoverage(tree, definitions, catalog);
  assert.deepEqual(coverage.map(row => [row.equipmentId, row.measure, row.unknownNodeIds, row.needsDefinition]), [
    ["demo-at-team", "team", ["p"], false], ["demo-ifv", "vehicle", [], false],
    ["legacy-empty", undefined, [], false], ["undefined-id", undefined, [], true],
  ]);
  assert.deepEqual(definitions.defaultTraining, { level: 2, progress: 72 });
  const partial = writeCombatManifest(dir, { ...selection, components: selection.components.slice(1) });
  assert.throws(() => loadFormationCombatDefinitions(dir, partial), { code: "INVALID_COMBAT_DEFINITION" });
});
