import { combatSelectionSchema, makeCombatManifest, combatManifestRef, type CombatComponent } from "../model/combat-rules.js";
import { defineFormationCombat, equipmentCombatCoverage, readFormationEquipmentCatalog } from "../formations/combat-definition.js";
import { initializeDeploymentReadiness } from "../readiness/formation.js";
import { parseReadinessRules } from "../readiness/rules.js";
import { parseTacticRules } from "../tactics/rules.js";
import { applyR2OpeningRoutes, campaignDynamicGround, r2CampaignRules } from "../simulation/r2-campaign-rules.js";
import { loadCombatManifest, readCombatResource } from "../storage/combat-resources.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import { loadOfficialState, type RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";

function requireHost(ctx: RunContext) {
  if (!ctx.auth.host) throw new RuntimeError("PERMISSION_DENIED", "只有在任主持人可读取或预览战役规则配置");
  return loadOfficialState(ctx.deps.saveDir);
}

export function getHostCombatRules(ctx: RunContext) {
  const state = requireHost(ctx);
  const ref = state.combatRules;
  if (!ref) return { status: "legacy" as const };
  const manifest = loadCombatManifest(ctx.deps.saveDir, ref);
  return { status: "locked" as const, reference: ref, selection: { ...manifest,
    components: manifest.components.map(row => readCombatResource(ctx.deps.saveDir, row.path) as CombatComponent) } };
}

/** 无状态校验及摘要预览。不改任何现有规则包、工作稿、版本或正式存档。 */
export function previewHostCombatRules(ctx: RunContext, input: { selection?: unknown }) {
  const state = requireHost(ctx);
  const parsed = combatSelectionSchema.safeParse(input.selection);
  if (!parsed.success) return { valid: false, issues: parsed.error.issues.map(row => ({ path: row.path.join("."), code: row.code })) };
  const candidate = parsed.data;
  const issues: Array<{ path: string; code: string }> = [];
  const check = (path: string, code: string, fn: () => void) => {
    try { fn(); } catch { issues.push({ path, code }); }
  };
  let digest: string | undefined;
  let coverage: ReturnType<typeof equipmentCombatCoverage> | undefined;
  let catalog: EquipmentCatalog | undefined;
  check("rules.version", "MANIFEST_MISMATCH", () => { digest = combatManifestRef(makeCombatManifest(candidate)).digest; });
  if (candidate.version === "R2") {
    if (!candidate.synthetic && !state.formations.metadata?.activeSeats) issues.push({ path: "synthetic", code: "R2_SECTOR_REQUIRED" });
    check("rules.dynamicGround", "DYNAMIC_RULES_INVALID", () => { campaignDynamicGround.parse(candidate.rules.dynamicGround); });
    check("rules.readiness", "READINESS_RULES_INVALID", () => { parseReadinessRules(candidate.rules.readiness); });
    check("rules.tactics", "TACTIC_RULES_INVALID", () => { parseTacticRules(candidate.rules.tactics); });
    check("rules.r2Campaign", "R2_CAMPAIGN_NOT_READY", () => {
      const config = r2CampaignRules.parse(candidate.rules.r2Campaign);
      const preview = structuredClone(state);
      for (const entity of preview.deployments?.entities ?? []) delete entity.readiness;
      applyR2OpeningRoutes(initializeDeploymentReadiness(preview, parseReadinessRules(candidate.rules.readiness)), config);
    });
    const catalogRef = state.formations.equipmentCatalogRef;
    if (catalogRef) check("scenario.equipmentCatalog", "SCENARIO_CATALOG_UNAVAILABLE", () => {
      catalog = readFormationEquipmentCatalog(ctx.deps.saveDir, state.formations);
    });
    check("components", "FORMATION_DEFINITIONS_INVALID", () => {
      const equipment = candidate.components.filter(row => row.kind === "equipment");
      const personnel = candidate.components.filter(row => row.kind === "personnel");
      if (equipment.length !== 1 || personnel.length !== 1) throw Error();
      const definitions = defineFormationCombat(equipment[0]!.value, personnel[0]!.value);
      if (!catalogRef || catalog) coverage = equipmentCombatCoverage(state.formations, definitions, catalog);
    });
  }
  return { valid: issues.length === 0, issues, digest, requiresNewSave: state.combatRules?.digest !== digest,
    ...(coverage ? { scenarioCoverage: { complete: coverage.every(row => !row.needsDefinition && !row.unknownNodeIds.length), equipment: coverage } } : {}) };
}
