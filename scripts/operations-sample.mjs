import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runtimeLogger } from '../dist/src/logging/index.js';
import { openDecisionRuntime } from '../dist/src/runtime/service.js';
import { agentJobs } from '../dist/src/runtime/agent-jobs.js';
import { RuntimeError } from '../dist/src/runtime/errors.js';
import { listenViewerServer } from '../dist/src/viewer/server.js';
import { input, jobFixture, reply, seats } from '../dist/tests/job-fixture.js';

const base = resolve('.runtime');
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(join(base, 'operations-'));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = dir;
const { saveDir, host } = jobFixture();
const logger = runtimeLogger(join(dir, 'logs'), 'sample');
const runtime = openDecisionRuntime({ saveDir, logger });
let failures = 0;
const jobs = agentJobs(runtime);
jobs.configure({
  seats,
  retryDelaysMs: [1000, 2000],
  model: {
    generate(context) {
      if (context.seat === 'red:hq' && failures++ < 3) throw new RuntimeError('AGENT_MODEL_TIMEOUT', '合成超时');
      context.onUsage?.(48);
      return reply(context);
    },
  },
});
jobs.start(host, { ...input, operationId: 'offline-recon-demo' });
const viewer = await listenViewerServer({ saveDir, runtime, host: '127.0.0.1', port: 0 });
console.log(`离线合成演示 · ${viewer.url} · ${dir}`);
console.log('打开「运行诊断」：蓝方成功，红方两次自动重试后暂停。选择「重试未完成席位」可继续。用量为模拟值。');
