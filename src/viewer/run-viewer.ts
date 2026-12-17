import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { loadScenario } from "../scenario/index.js";
import { listenViewerServer } from "./server.js";

function parseArgs(argv: string[]): {
  saveDir: string;
  port: number;
  host: string;
  open: boolean;
} {
  let saveDir = resolve(process.cwd(), ".runtime/demo/official");
  let port = Number(process.env.PORT ?? 4173);
  let host = process.env.HOST ?? "127.0.0.1";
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
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.saveDir)) {
    console.error("未找到演示存档。请先运行 npm run demo。");
    process.exit(1);
  }
  const scenarioAssets = resolve(process.cwd(), "assets");
  const scenario = loadScenario(scenarioAssets);
  const running = await listenViewerServer({
    saveDir: args.saveDir,
    terrainDir: resolve(scenarioAssets, "terrain"),
    scenarioDir: scenario.scenarioDir,
    viewerAssetsDir: resolve(scenarioAssets, "viewer"),
    host: args.host,
    port: args.port,
  });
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
