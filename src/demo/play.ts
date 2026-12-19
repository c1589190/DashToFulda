import { resolve } from 'node:path';
import { openGame, readStartup } from '../config/startup.js';
import { Logger, RotatingFileSink } from '../logging/index.js';
import { ensureDecisionRuntimeHost, openDecisionRuntime } from '../runtime/service.js';
import { listenViewerServer } from '../viewer/server.js';

const config = readStartup();
const preview = process.argv.includes('--mob1980');
const profile = preview ? config.preview : config.play;
const saveDir = resolve(preview ? config.preview.saveDir : config.saveDir);
const port = Number(process.env.PORT ?? profile.port);
const logger = new Logger({ sink: new RotatingFileSink({ dir: resolve(config.logDir), baseName: 'campaign' }) });
const game = openGame(config, saveDir, logger);
const hostToken = process.env.DASHTOFULDA_HOST_TOKEN?.trim();
const runtime = hostToken ? ensureDecisionRuntimeHost({ saveDir, logger, hostToken }) : openDecisionRuntime({ saveDir, logger });
const server = await listenViewerServer({
  saveDir, runtime, host: config.play.host, port,
  scenarioDir: resolve(config.assetsDir, 'scenario'),
  terrainDir: resolve(config.assetsDir, 'terrain'),
});
console.log(`${game.name} · H+${game.hour} · ${server.url}\n存档 ${saveDir}`);
if (!runtime.store.exists()) console.log('首次主持请设置 DASHTOFULDA_HOST_TOKEN 后重启，或通过 MCP 初始化主推。');
