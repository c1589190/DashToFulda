import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger, RotatingFileSink } from '../logging/index.js';
import { ensureDecisionRuntimeHost, openDecisionRuntime } from '../runtime/service.js';
import { initializeStore, readCurrentPointer } from '../storage/campaign-store.js';
import { listenViewerServer } from '../viewer/server.js';
import { loadScenario } from '../scenario/index.js';

const preview = process.argv.includes('--mob1980');
const saveDir = resolve(preview ? '.runtime/fulda-1980-mob-v1' : '.runtime/fulda-1980');
const logger = new Logger({ sink: new RotatingFileSink({ dir: resolve('.runtime/logs'), baseName: 'campaign' }) });
if (!existsSync(saveDir)) {
  const scenario = loadScenario(resolve('assets'));
  mkdirSync(saveDir, { recursive: true });
  initializeStore(saveDir, scenario.openingState, logger);
}
const pointer = readCurrentPointer(saveDir);
if (pointer.campaignId !== 'fulda-1980') throw Error('存档与富尔达 1980 不匹配');
const hostToken = process.env.DASHTOFULDA_HOST_TOKEN?.trim();
const runtime = hostToken ? ensureDecisionRuntimeHost({ saveDir, logger, hostToken }) : openDecisionRuntime({ saveDir, logger });
const server = await listenViewerServer({ saveDir, runtime, host: '127.0.0.1', port: Number(process.env.PORT ?? (preview ? 4174 : 4173)) });
console.log(`富尔达 1980 · H+${pointer.hour} · ${server.url}\n存档 ${saveDir}`);
if (!runtime.store.exists()) console.log('首次主持请设置 DASHTOFULDA_HOST_TOKEN 后重启，或通过 MCP 初始化主推。');
