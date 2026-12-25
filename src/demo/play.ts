import { resolve } from 'node:path';
import { openGame, readStartup } from '../config/startup.js';
import { runtimeLogger } from '../logging/index.js';
import { ensureDecisionRuntimeHost, openDecisionRuntime } from '../runtime/service.js';
import { launchViewer, startupPolicy } from '../viewer/startup.js';

async function main() {
  const config = readStartup(process.env.DASHTOFULDA_CONFIG ?? 'config/central.json');
  const preview = process.argv.includes('--mob1980');
  const profile = preview ? config.preview : config.play;
  const saveDir = resolve(preview ? config.preview.saveDir : config.saveDir);
  const index = process.argv.indexOf('--port');
  const port = Number(index < 0 ? process.env.PORT ?? profile.port : process.argv[index + 1]);
  const logger = runtimeLogger(config.logDir, 'campaign');
  const host = config.play.host;
  const server = await launchViewer({
    saveDir, host, port,
    scenarioDir: resolve(config.assetsDir, 'scenario'),
    terrainDir: resolve(config.assetsDir, 'terrain'),
  }, startupPolicy(), logger, options => {
    const game = openGame(config, saveDir, logger);
    const hostToken = process.env.DASHTOFULDA_HOST_TOKEN?.trim();
    const runtime = hostToken ? ensureDecisionRuntimeHost({ saveDir, logger, hostToken }) : openDecisionRuntime({ saveDir, logger });
    if (!runtime.store.exists() && ['localhost', '127.0.0.1', '::1'].includes(host)) runtime.bootstrapHost();
    if (!runtime.store.exists()) console.log('首次主持请设置 DASHTOFULDA_HOST_TOKEN 后重启，或通过 MCP 初始化主推。');
    options.runtime = runtime;
    console.log(`${game.name} · H+${game.hour}`);
  });
  console.log(`${server.reused ? '复用' : '启动'}工作台 · ${server.url}\n存档 ${saveDir}`);
  if (!server.reused) {
    const shutdown = () => void server.close();
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
}
main().catch(error => {console.error('工作台启动失败：', error.message);process.exitCode=1;});
