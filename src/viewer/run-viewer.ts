import { readStartup, type Startup } from '../config/startup.js';
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { launchViewer,startupPolicy } from './startup.js';
import { runtimeLogger } from '../logging/index.js';
import { DecisionRuntimeService } from "../runtime/service.js";

function parseArgs(argv: string[], defaults: Startup['viewer']): {
  saveDir: string;
  port: number;
  host: string;
  open: boolean;
} {
  let saveDir = resolve(defaults.saveDir);
  let port = Number(process.env.PORT ?? defaults.port);
  let host = process.env.HOST ?? defaults.host;
  let open = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--save" && next) {
      saveDir = resolve(process.cwd(), next);
      i += 1;
    } else if (arg === "--port" && next) {
      port = Number(next);
      i += 1;
    } else if (arg === "--host" && next) {
      host = next;
      i += 1;
    } else if (arg === "--open") {
      open = true;
    }
  }
  return { saveDir, port, host, open };
}

async function main(): Promise<void> {
  const config = readStartup();
  const args = parseArgs(process.argv.slice(2), config.viewer);
  if (!existsSync(args.saveDir)) {
    console.error("未找到演示存档。请先运行 npm run demo。");
    process.exit(1);
  }
  const scenarioAssets = resolve(config.assetsDir);
  const workFile = resolve(args.saveDir, "work", "campaign.json");
  const runtime = existsSync(workFile)
    ? new DecisionRuntimeService({ saveDir: args.saveDir })
    : undefined;
  const running = await launchViewer({
    readOnly: true,
    saveDir: args.saveDir,
    terrainDir: resolve(scenarioAssets, "terrain"),
    scenarioDir: resolve(scenarioAssets, 'scenario'),
    viewerAssetsDir: resolve(scenarioAssets, "viewer"),
    host: args.host,
    port: args.port,
    ...(runtime ? { runtime } : {}),
  },startupPolicy(),runtimeLogger(config.logDir,'campaign'));
  console.log(`DashToFulda 只读复盘已启动：${running.url}`);
  console.log(`读取存档：${args.saveDir}`);
  console.log("页面仅展示已发布节点与真实地形样例；按 Ctrl+C 结束。");
  if (args.open) {
    const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const child = spawn(command, process.platform === "win32" ? ["/c", "start", "", running.url] : [running.url], {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {
      // 无法自动打开浏览器时，已打印地址供手动访问。
    });
    child.unref();
  }
  if (running.reused) return;
  const shutdown = (): void => {
    running.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  console.error("复盘服务启动失败：", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
