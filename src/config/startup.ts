import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Logger } from '../logging/logger.js';
import { sectorProfile, selectSector, validateSector } from '../scenario/sector.js';
import { loadScenario } from '../scenario/index.js';
import { initializeStore, loadPublishedCampaign } from '../storage/campaign-store.js';
import { combatManifestRef, combatSelectionSchema, makeCombatManifest } from '../model/combat-rules.js';
import { writeCombatManifest } from '../storage/combat-resources.js';
import { parseReadinessRules } from '../readiness/rules.js';
import { applyR2OpeningRoutes, r2CampaignRules } from '../simulation/r2-campaign-rules.js';
import { initializeDeploymentReadiness } from '../readiness/formation.js';
import { syncUnitProjection } from '../deployment/projection.js';

const path = z.string().trim().min(1);
const port = z.number().int().min(1).max(65535);
const endpoint = z.strictObject({ host: path, port });
const pct = z.number().min(0).max(100);
const schema = z.strictObject({
  assetsDir: path,
  saveDir: path,
  logDir: path,
  play: endpoint,
  preview: z.strictObject({ saveDir: path, port }),
  mcp: endpoint,
  viewer: endpoint.extend({ saveDir: path }),
  groundPowerBonusPct: z.strictObject({ blue: pct, red: pct }),
  sector: sectorProfile.optional(),
  combatRules: combatSelectionSchema.optional(),
});
export type Startup = z.infer<typeof schema>;

export function readStartup(file = process.env.DASHTOFULDA_CONFIG ?? 'config/startup.json'): Startup {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(resolve(file), 'utf8'));
  } catch {
    throw new Error(`无法读取启动配置 ${file}，请检查路径和 JSON 格式`);
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    const fields = result.error.issues.map(issue => issue.path.join('.') || '根对象');
    throw new Error(`启动配置无效 ${fields.join('、')}`);
  }
  return result.data;
}

export function configuredScenario(config: Startup) {
  const base = loadScenario(resolve(config.assetsDir));
  const scenario = config.sector ? selectSector(base, config.sector) : base;
  const bonus = config.groundPowerBonusPct;
  if (bonus.blue || bonus.red) scenario.openingState.groundPowerBonusPct = { ...bonus };
  return scenario;
}

export function openGame(config: Startup, saveDir: string, logger?: Logger) {
  const { meta, openingState } = configuredScenario(config);
  if (!existsSync(saveDir)) {
    if (!config.combatRules) throw new Error('RULES_REQUIRED：新局须明确选择 combatRules');
    if (!meta.synthetic && config.combatRules.version !== 'R2') throw Error('RULES_NOT_READY：新战局仅支持六维陆战，请使用配置 config/central.json');
    if (config.sector && (config.combatRules.version !== 'R2' || !config.combatRules.rules.r2Campaign || !r2CampaignRules.parse(config.combatRules.rules.r2Campaign).cityControl)) throw Error('RULES_NOT_READY：分区剧本只允许六维陆战');
    if (config.combatRules.version === 'R2' && (config.combatRules.synthetic !== meta.synthetic || (!meta.synthetic && !config.sector))) {
      throw new Error('RULES_NOT_READY：剧本与六维规则包不匹配');
    }
    const readiness = config.combatRules.version === 'R2' && config.combatRules.rules.readiness !== undefined
      ? parseReadinessRules(config.combatRules.rules.readiness) : undefined;
    const opening = readiness ? syncUnitProjection(initializeDeploymentReadiness(openingState, readiness)) : openingState;
    if (config.combatRules.version === 'R2' && config.combatRules.rules.r2Campaign !== undefined) {
      const settings = r2CampaignRules.safeParse(config.combatRules.rules.r2Campaign);
      if (!settings.success || !readiness) throw new Error('RULES_NOT_READY：R2 合成战役配置不完整');
      if (config.sector) validateSector(opening,config.combatRules,settings.data);
      applyR2OpeningRoutes(opening, settings.data);
    }
    opening.combatRules = writeCombatManifest(saveDir, config.combatRules);
    initializeStore(saveDir, opening, logger);
  }
  const { state } = loadPublishedCampaign(saveDir, { logger });
  if (!state.combatRules && config.combatRules?.version === 'R2') {
    throw new Error('RULES_DIGEST_MISMATCH：旧档保留原轮规则；R2 请另建独立合成存档');
  }
  if (state.combatRules && config.combatRules &&
      combatManifestRef(makeCombatManifest(config.combatRules)).digest !== state.combatRules.digest) {
    throw new Error('RULES_DIGEST_MISMATCH：存档已锁定规则配置，请使用对应配置或新建独立存档');
  }
  const bonus = state.groundPowerBonusPct;
  // The existing H+0 campaign opted into the southern roster only. Preserve its original reinforcement ledger.
  const southOverlay = state.scenarioVersion === '0.2.0-south.1' && meta.version === '0.3.0' &&
    meta.files.south && !state.reforger && state.units['red-south-hq'] && state.units['blue-south-hq'];
  if (state.campaignId !== meta.campaignId || (state.scenarioVersion !== meta.version && !southOverlay) ||
      (bonus?.red ?? 0) !== config.groundPowerBonusPct.red ||
      (bonus?.blue ?? 0) !== config.groundPowerBonusPct.blue) {
    throw new Error('存档与配置的剧本、版本或战力加成不一致，请恢复对应配置或指定新的存档目录');
  }
  return { name: meta.name, hour: state.hour };
}
