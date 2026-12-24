#!/usr/bin/env node
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  correctBranch,
  createTimelineSave,
  forkFromOpening,
  openTimelineRuntime,
  signReplaySteps,
  upgradeEnv,
} from "../dist/tests/timeline-helpers.js";

const args = process.argv.slice(2);
const serve = args.includes('--serve');
const saveDir = resolve(args.find(arg => arg !== '--serve') ?? '.runtime/timeline-sample');
mkdirSync(dirname(saveDir), { recursive: true });
try {
  mkdirSync(saveDir);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  throw new Error('样例目录已存在，请指定一个新目录。原目录已保留。');
}

const { runtimeLogger } = await import('../dist/src/logging/runtime.js');
const logger = runtimeLogger(`${saveDir}.logs`, 'sample');
const fixture = createTimelineSave("timeline-sample", { rulePath: "R1", recon: true }, saveDir, logger);
const env = openTimelineRuntime(fixture, logger);
const service = env.getService();
upgradeEnv(env, "sample-upgrade");
const branch = forkFromOpening(env, "sample-fork", "H+16 修正分支");
const corrected = correctBranch(
  env,
  branch.branchId,
  [
    {
      target: { kind: "unit.morale", unitId: "red-1st-armor" },
      expectedValue: "high",
      newValue: "low",
    },
  ],
  "合成样例：校正 H+16 士气",
  "sample-correction",
);
if (!corrected.preview.valid) {
  throw new Error(`样例更正未通过：${JSON.stringify(corrected.preview.issues)}`);
}
const mainHead = service.listTimelineNodes(env.host, {}).formal.headNodeId;
const target = service
  .listTimelineNodes(env.host, {})
  .nodes.find((node) => node.hour === 24 && node.kind === "round");
if (!target) throw new Error("样例缺少 H+24 目标节点");
let replay = service.startTimelineReplay(env.host, {
  operationId: "sample-replay",
  branchId: branch.branchId,
  targetNodeId: target.nodeId,
});
replay = signReplaySteps(env, replay, "sample-sign");
if (replay.status !== "completed") {
  throw new Error(`样例重推未完成：${replay.status}`);
}
const comparison = service.compareTimelineNodes(env.host, {
  fromNodeId: mainHead,
  toNodeId: replay.branch.headNodeId,
});
const original = service.getTimelineNode(env.host, { nodeId: mainHead, includeState: true });
const branchHead = service.getTimelineNode(env.host, {
  nodeId: replay.branch.headNodeId,
  includeState: true,
});
console.log('合成时间线样例已生成');
console.log(`存档目录：${saveDir}`);
console.log(`原线正式头：${mainHead}（H+${original.node.hour}）`);
console.log(`修正分支：${branch.branchId}，分支头：${replay.branch.headNodeId}（H+${branchHead.node.hour}）`);
console.log(
  `差异：单位 ${comparison.summary.unitsChanged}，账目 ${comparison.summary.ledgersChanged}，事件 ${comparison.summary.eventsChanged}，受影响战报 ${comparison.summary.reportsAffected}`,
);
console.log(`比较摘要 comparisonDigest：${comparison.comparisonDigest}`);
console.log(`原线士气：${original.state.units["red-1st-armor"].morale}；修正线士气：${branchHead.state.units["red-1st-armor"].morale}`);
if (serve) {
  const { listenViewerServer } = await import('../dist/src/viewer/server.js');
  const viewer = await listenViewerServer({ saveDir, runtime: service, host:'127.0.0.1', port:0 });
  console.log(`本机合成主持工作台：${viewer.url}（样例登录说明见 docs/timeline-branch-replay.md）`);
} else {
  console.log('可用 npm run viewer -- --save <上方存档目录> --port 4175 只读复盘');
}
