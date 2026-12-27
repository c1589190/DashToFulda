import { listenMcpHttpServer } from '../mcp/http.js';
import type { DecisionRuntimeService } from '../runtime/service.js';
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
  let shared: DecisionRuntimeService | undefined;
  const server = await launchViewer({
    saveDir, host, port,
    scenarioDir: resolve(config.assetsDir, 'scenario'),
    terrainDir: resolve(config.assetsDir, 'terrain'),
    ...(process.argv.includes('--external') ? {atlasDir:resolve(config.assetsDir,'atlas')} : {}),
  }, startupPolicy(), logger, options => {
    if(!process.argv.includes('--external') && openDecisionRuntime({saveDir,logger}).store.readCampaign()?.externalCommand)
      throw Error('外部指挥档请使用 fulda 入口');
    const game = openGame(config, saveDir, logger);
    const hostToken = process.env.DASHTOFULDA_HOST_TOKEN?.trim();
    const optionsForRun={saveDir,logger,externalCommand:process.argv.includes('--external')};
    const runtime = hostToken ? ensureDecisionRuntimeHost({ ...optionsForRun, hostToken }) : openDecisionRuntime(optionsForRun);
    if (!runtime.store.exists() && optionsForRun.externalCommand) throw Error('请通过服务账户安全注入首次主推凭据 DASHTOFULDA_HOST_TOKEN');
    if (!runtime.store.exists() && ['localhost', '127.0.0.1', '::1'].includes(host)) runtime.bootstrapHost();
    if (!runtime.store.exists()) console.log('首次主持请设置 DASHTOFULDA_HOST_TOKEN 后重启，或通过 MCP 初始化主推。');
    options.runtime = runtime;
    shared = runtime;
    console.log(`${game.name} · H+${game.hour}`);
  });
  console.log(`${server.reused ? '复用' : '启动'}工作台 · ${server.url}\n存档 ${saveDir}`);
  if (!server.reused) {
    const mcp = shared && process.argv.includes('--external') ? await listenMcpHttpServer({service:shared, external:true, host:'127.0.0.1', port:config.mcp.port})
      .catch(async error=>{await server.close();throw error}) : undefined;
    if (mcp) console.log(`共享席位 MCP · ${mcp.url}`);
    const shutdown = () => { void mcp?.close(); void server.close(); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
}
main().catch(error => {console.error('工作台启动失败：', error.message);process.exitCode=1;});
