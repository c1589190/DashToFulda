import { readStartup } from '../config/startup.js';
import { agentJobs } from "../runtime/agent-jobs.js";
import { createOpenAiCompatibleModel, loadSeatAgentConfigs } from "../runtime/agent-config.js";
import { createOpenAiCompatibleTranslationModel } from "../runtime/command-translation.js";
import { createOpenAiCompatibleAssessmentModel } from "../runtime/command-assessment.js";
import { join, resolve } from "node:path";
import { Logger } from "../logging/logger.js";
import { RotatingFileSink } from "../logging/file-sink.js";
import { ensureDecisionRuntimeHost, openDecisionRuntime } from "../runtime/service.js";
import { createDecisionMcpServer } from "./server.js";
import { listenMcpHttpServer } from "./http.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

export interface ServeCliOptions {
  saveDir: string;
  stdio?: boolean;
  host?: string;
  port?: number;
  token?: string;
  hostToken?: string;
  llmFile?: string;
  logDir?: string;
}

function parseArgs(argv: string[]): ServeCliOptions & { help?: boolean } {
  const output: Partial<ServeCliOptions> & { help?: boolean } = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = () => argv[++i];
    if (arg === "--help" || arg === "-h") output.help = true;
    else if (arg === "--stdio") output.stdio = true;
    else if (arg === "--save") output.saveDir = next();
    else if (arg === "--host") output.host = next();
    else if (arg === "--port") output.port = Number(next());
    else if (arg === "--token") output.token = next();
    else if (arg === "--host-token") output.hostToken = next();
    else if (arg === "--llm") output.llmFile = next();
    else if (arg === "--log-dir") output.logDir = next();
    else if (!arg.startsWith("--") && !output.saveDir) output.saveDir = arg;
    else throw new Error(`未知参数：${arg}`);
  }
  const config = readStartup();
  output.logDir ??= config.logDir;
  if (!output.saveDir) output.saveDir = process.env.DASHTOFULDA_SAVE || config.saveDir;
  if (!output.token) output.token = process.env.DASHTOFULDA_TOKEN;
  if (!output.hostToken) output.hostToken = process.env.DASHTOFULDA_HOST_TOKEN;
  if (!output.host) output.host = process.env.DASHTOFULDA_MCP_HOST ?? config.mcp.host;
  if (output.port === undefined) {
    const raw = process.env.DASHTOFULDA_MCP_PORT;
    output.port = raw ? Number(raw) : config.mcp.port;
  }
  if (!Number.isFinite(output.port)) throw new Error("端口无效");
  return output as ServeCliOptions & { help?: boolean };
}

function makeLogger(saveDir: string, logDir?: string): Logger {
  const dir = resolve(logDir ?? join(process.cwd(), ".runtime", "logs"));
  const sink = new RotatingFileSink({ dir, baseName: "mcp" });
  return new Logger({
    sink,
    level: process.env.DASHTOFULDA_LOG_DEBUG === "1" ? "debug" : "info",
  });
}

function usage(): string {
  return [
    "用法：node dist/src/mcp/serve.js [--save <存档目录>] [--stdio] [--host 127.0.0.1] [--port 8765]",
    "stdio 模式从 DASHTOFULDA_TOKEN 或 --token 读取连接凭据；不要向标准输出打印日志。",
    "可选 --llm <llm.json> 加载 profiles_file，允许主推调度付费模型。",
    "首次初始化可用 --host-token 或 DASHTOFULDA_HOST_TOKEN 创建主推身份。",
  ].join("\n");
}

export async function serveCli(argv: string[]): Promise<void> {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const saveDir = resolve(options.saveDir);
  const logger = makeLogger(saveDir, options.logDir);
  const hostToken = options.hostToken?.trim();
  let service = openDecisionRuntime({ saveDir, logger });
  if (!service.store.exists()) {
    if (!hostToken) {
      throw new Error("工作存档尚未初始化，需要 --host-token 或 DASHTOFULDA_HOST_TOKEN");
    }
    service = ensureDecisionRuntimeHost({
      saveDir,
      logger,
      hostToken,
    });
  } else if (hostToken) {
    const detail = service.authenticateDetail(hostToken);
    if (!detail.auth.host) throw new Error("--host-token 不是在任主推凭据");
  }

  if (options.llmFile) {
    const { seats, llm } = loadSeatAgentConfigs({ llmFile: options.llmFile });
    agentJobs(service).configure({ seats, model: createOpenAiCompatibleModel(llm!) });
    service.setCommandTranslationModel(createOpenAiCompatibleTranslationModel(llm!));
    service.setCommandAssessmentModel(createOpenAiCompatibleAssessmentModel(llm!));
  }
  if (options.stdio) {
    const token = options.token?.trim();
    if (!token) throw new Error("stdio 模式需要 --token 或 DASHTOFULDA_TOKEN");
    service.authenticate(token);
    const server = createDecisionMcpServer(service, token);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return;
  }

  const running = await listenMcpHttpServer({
    service,
    host: options.host,
    port: options.port,
  });
  process.stdout.write(`DM–GM MCP server listening on ${running.url} (save: ${saveDir})\n`);
  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

import { pathToFileURL } from 'node:url';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serveCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "启动失败"}\n`);
    process.exit(1);
  });
}
