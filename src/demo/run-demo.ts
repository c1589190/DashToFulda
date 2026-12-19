import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { executeScenarioRound } from "../campaign/service.js";
import {
  Logger,
  RotatingFileSink,
} from "../logging/index.js";
import { loadPublishedCampaign, loadPublishedChain, initializeStore } from "../storage/campaign-store.js";
import { digestOf } from "../storage/digest.js";
import { configuredScenario, readStartup } from '../config/startup.js';

function summarizeSave(saveDir: string): {
  finalHour: number;
  finalStateDigest: string;
  historyCount: number;
  historyDigests: string[];
} {
  const loaded = loadPublishedCampaign(saveDir, { log: false });
  const chain = loadPublishedChain(saveDir);
  const last = chain.rounds[chain.rounds.length - 1];
  const state = last?.history.stateAfter ?? loaded.state;
  return {
    finalHour: chain.pointer.hour,
    finalStateDigest: digestOf(state),
    historyCount: chain.pointer.historyPaths.length,
    historyDigests: chain.rounds.map((item) => item.history.digest),
  };
}

function main(): void {
  const root = process.cwd();
  const runtimeDir = resolve(root, ".runtime/demo");
  const config = readStartup();
  for (const path of [config.saveDir, config.preview.saveDir, config.assetsDir]) {
    if (resolve(path) === runtimeDir || resolve(path).startsWith(runtimeDir + sep)) {
      throw new Error('演示会重建 .runtime/demo，请将正式存档、试验存档和剧本放在该目录之外');
    }
  }
  const scenario = configuredScenario(config);
  const logsDir = resolve(config.logDir);
  rmSync(runtimeDir, { recursive: true, force: true });
  const sink = new RotatingFileSink({ dir: logsDir, baseName: "demo" });
  const debug = process.env.DASHTOFULDA_LOG_DEBUG === "1";
  const logger = new Logger({ sink, level: debug ? "debug" : "info", debug });


  const officialDir = resolve(runtimeDir, "official");
  initializeStore(officialDir, structuredClone(scenario.openingState), logger);
  const continuousOutcomes = scenario.rounds.map((round) =>
    executeScenarioRound({ saveDir: officialDir, round, logger }),
  );
  const continuous = summarizeSave(officialDir);

  const resumeDir = resolve(runtimeDir, "resume");
  initializeStore(resumeDir, structuredClone(scenario.openingState), logger);
  executeScenarioRound({ saveDir: resumeDir, round: scenario.rounds[0]!, logger });
  const continueScript = join(dirname(fileURLToPath(import.meta.url)), "continue-round.js");
  const childOutput = execFileSync(
    process.execPath,
    [continueScript, resumeDir, "1", resolve(config.assetsDir)],
    { cwd: root, encoding: "utf8" },
  );
  const childLines = childOutput.trim().split("\n");
  const childSummary = JSON.parse(childLines[childLines.length - 1] ?? "{}") as {
    processPid?: number;
    loadedFromHour?: number;
    finalHour?: number;
    finalStateDigest?: string;
    historyCount?: number;
    historyDigests?: string[];
  };
  const resumed = summarizeSave(resumeDir);

  const matches =
    continuous.finalHour === 8 &&
    resumed.finalHour === 8 &&
    continuous.finalStateDigest === resumed.finalStateDigest &&
    continuous.historyCount === 2 &&
    resumed.historyCount === 2 &&
    JSON.stringify(continuous.historyDigests) === JSON.stringify(resumed.historyDigests);
  if (!matches) {
    throw new Error("连续执行与新进程恢复结果不一致");
  }

  console.log(`${scenario.meta.name} · 两轮推演`);
  console.log(`说明：${scenario.meta.notice}`);
  console.log(
    `连续执行：H+0 → H+4 → H+8；历史记录 ${continuous.historyCount} 条；正式状态摘要 ${continuous.finalStateDigest.slice(0, 16)}…`,
  );
  console.log(
    `新进程恢复：PID ${childSummary.processPid} 从 H+${childSummary.loadedFromHour ?? 4} 续推到 H+${resumed.finalHour}；历史记录 ${resumed.historyCount} 条；正式状态摘要 ${resumed.finalStateDigest.slice(0, 16)}…`,
  );
  console.log(`一致性校验：通过（连续结果、恢复结果与两条历史记录一致）`);
  console.log(`演示存档：${officialDir}`);
  console.log("离线复盘：运行 npm run viewer（默认读取上述演示存档）");
  console.log(`日志：${logsDir}（轮转上限默认 1 MiB × 3 份，含当前文件）`);
  void continuousOutcomes;
}

main();
