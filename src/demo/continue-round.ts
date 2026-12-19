import { readStartup } from '../config/startup.js';
import { resolve } from "node:path";
import { executeScenarioRound } from "../campaign/service.js";
import {
  Logger,
  RotatingFileSink,
} from "../logging/index.js";
import { loadPublishedChain } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { loadScenario } from '../scenario/index.js';

async function main(): Promise<void> {
  const [saveArg, roundIndexArg = "1", assetsArg] = process.argv.slice(2);
  if (!saveArg) {
    throw new Error("缺少存档目录参数");
  }
  const saveDir = resolve(process.cwd(), saveArg);
  const config = readStartup();
  const assetsDir = resolve(process.cwd(), assetsArg ?? config.assetsDir);
  const roundIndex = Number.parseInt(roundIndexArg, 10);
  const scenario = loadScenario(assetsDir);
  const round = scenario.rounds[roundIndex];
  if (!round) {
    throw new Error(`未知轮次索引：${roundIndexArg}`);
  }
  const sink = new RotatingFileSink({
    dir: resolve(config.logDir),
    baseName: "demo-continue",
  });
  const debug = process.env.DASHTOFULDA_LOG_DEBUG === "1";
  const logger = new Logger({ sink, level: debug ? "debug" : "info", debug });
  const outcome = executeScenarioRound({
    saveDir,
    round,
    logger,
  });
  const chain = loadPublishedChain(saveDir);
  const lastRound = chain.rounds[chain.rounds.length - 1];
  const finalState = lastRound?.history.stateAfter ?? chain.openingState;
  const output = {
    synthetic: true,
    processPid: process.pid,
    loadedFromHour: outcome.result.openingHour,
    finalHour: chain.pointer.hour,
    finalStateDigest: digestOf(finalState),
    historyCount: chain.pointer.historyPaths.length,
    historyDigests: chain.rounds.map((item) => item.history.digest),
    commitStatus: outcome.commit.status,
  };
  process.stdout.write(`${JSON.stringify(output)}\n`);
}

main().catch((error: unknown) => {
  const detail =
    error instanceof Error
      ? (error as Error & { code?: string }).code ?? error.message
      : String(error);
  process.stderr.write(`从存档恢复续推失败：${detail}\n`);
  process.exit(1);
});
