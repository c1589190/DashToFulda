import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Logger } from '../logging/logger.js';
import { loadScenario } from '../scenario/index.js';
import { initializeStore, loadPublishedCampaign } from '../storage/campaign-store.js';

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
  const scenario = loadScenario(resolve(config.assetsDir));
  const bonus = config.groundPowerBonusPct;
  if (bonus.blue || bonus.red) scenario.openingState.groundPowerBonusPct = { ...bonus };
  return scenario;
}

export function openGame(config: Startup, saveDir: string, logger?: Logger) {
  const { meta, openingState } = configuredScenario(config);
  if (!existsSync(saveDir)) {
    mkdirSync(saveDir, { recursive: true });
    initializeStore(saveDir, openingState, logger);
  }
  const { state } = loadPublishedCampaign(saveDir, { logger });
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
