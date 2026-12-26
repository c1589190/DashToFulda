import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { jobFixture, input, seats, reply } from './job-fixture.js';
import { RuntimeError } from '../src/runtime/errors.js';
import { agentJobs } from '../src/runtime/agent-jobs.js';
import { JobStore, type Job } from '../src/runtime/agent-job-store.js';
import { writeJsonAtomic } from '../src/storage/io.js';
import { hashFiles, makeTempDir } from './helpers.js';
import { openDecisionRuntime } from '../src/runtime/service.js';
import { allNoneReconReferee, seatToken } from './runtime-helpers.js';
import { diagnosticReport } from '../src/logging/diagnostics.js';
import { runtimeLogger } from '../src/logging/runtime.js';

const timeout = () => new RuntimeError('AGENT_MODEL_TIMEOUT', 'PRIVATE_ERROR');
const ended = (job: Job) => job.status !== 'running' && job.status !== 'queued';

test('旧任务只读；跨实例查询与过期心跳不能抢占活进程，取消阻断迟到回复', async (t) => {
  const e = jobFixture(),
    s = new JobStore(e.service.store.rootDir);
  const other = agentJobs(e.restart());
  t.after(() => {
    e.jobs.stopPolling();
    other.stopPolling();
  });
  writeJsonAtomic(s.path('old'), { operationId: 'old', status: 'running' });
  const before = hashFiles(e.saveDir);
  assert.equal(other.status(e.host, 'old').status, 'interrupted');
  assert.deepEqual(hashFiles(e.saveDir), before);
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  e.jobs.configure({
    seats,
    model: {
      async generate(c) {
        await gate;
        return reply(c);
      },
    },
  });
  e.jobs.start(e.host, input);
  const active = await e.until((j) => j.calls === 2);
  other.configure({ seats, now: () => Date.now() + 60000, model: { generate: reply } });
  assert.equal(other.status(e.host, 'run').status, 'running');
  assert.throws(() => other.start(e.host, { ...input, operationId: 'race' }), { code: 'AGENT_BUSY' });
  assert.throws(() => other.act(e.principals.gm!, 'run', active.version, 'cancel'), { code: 'PERMISSION_DENIED' });
  assert.throws(() => other.act(e.host, 'run', active.version - 1, 'cancel'), { code: 'VERSION_CONFLICT' });
  other.act(e.host, 'run', active.version, 'cancel');
  release();
  await tick();
  await tick();
  assert.equal(e.jobs.status(e.host, 'run').status, 'cancelled');
  assert.equal(Object.values(e.service.store.readRound(0)!.intake).length, 0);
});

test('按失败席位退避，未知用量与已知零分开，耗尽交回主持人', async (t) => {
  const e = jobFixture();
  t.after(() => e.jobs.stopPolling());
  let now = 1000,
    recovered = false;
  const delays: number[] = [];
  e.jobs.configure({
    seats,
    now: () => now,
    retryDelaysMs: [10, 30],
    wait: async (ms) => {
      delays.push(ms);
      now += ms;
    },
    model: {
      generate(c) {
        if (c.seat === 'red:hq' && !recovered) throw timeout();
        c.onUsage?.(0);
        return reply(c);
      },
    },
  });
  e.jobs.start(e.host, input);
  const job = await e.until(ended);
  assert.equal(job.status, 'paused');
  assert.deepEqual(delays, [10, 30]);
  assert.deepEqual(
    job.progress.map((p) => [p.calls, p.withUsage, p.status]),
    [
      [3, 0, 'paused'],
      [2, 2, 'completed'],
    ],
  );
  assert.ok(!JSON.stringify(job).includes('PRIVATE_ERROR'));
  recovered = true;
  e.jobs.act(e.host, 'run', job.version, 'retry');
  assert.throws(() => e.jobs.act(e.host, 'run', job.version, 'retry'), { code: 'VERSION_CONFLICT' });
  const done = await e.until(ended);
  assert.equal(done.status, 'finished');
  assert.equal(done.calls, 7);
  assert.equal(done.progress[1]!.calls, 2);
  assert.equal(Object.values(e.service.store.readRound(0)!.intake).filter((r) => r.status === 'confirmed').length, 2);
});

test('重试不绕过调用预算，永久拒绝不重试', async (t) => {
  for (const transient of [true, false]) {
    const e = jobFixture();
    t.after(() => e.jobs.stopPolling());
    e.jobs.configure({
      seats: seats.slice(0, 1),
      retryDelaysMs: [0, 0],
      model: {
        generate() {
          throw transient ? timeout() : new RuntimeError('AGENT_MODEL_FAILED', '拒绝', { retryable: false });
        },
      },
    });
    e.jobs.start(e.host, { ...input, maxModelCalls: transient ? 2 : 8 });
    const j = await e.until(ended);
    assert.equal(j.status, 'paused');
    assert.equal(j.calls, transient ? 2 : 1);
  }
});

test('双席真实子进程退出，另一执行器恢复剩余退避，已交席位不重发', async (t) => {
  const e = jobFixture(),
    logDir = makeTempDir('recovery-report');
  const service = openDecisionRuntime({ saveDir: e.saveDir, logger: runtimeLogger(logDir, 'campaign') });
  const next = agentJobs(service),
    rival = agentJobs(e.restart());
  t.after(() => {
    next.stopPolling();
    rival.stopPolling();
  });
  const script = `
    import {openDecisionRuntime} from './dist/src/runtime/service.js';
    import {agentJobs} from './dist/src/runtime/agent-jobs.js';
    import {seats,input,reply} from './dist/tests/job-fixture.js';
    import {TOKENS} from './dist/tests/runtime-helpers.js';
    import {RuntimeError} from './dist/src/runtime/errors.js';
    import {runtimeLogger} from './dist/src/logging/runtime.js';
    const s=openDecisionRuntime({saveDir:process.argv[1],logger:runtimeLogger(process.argv[2],'mcp')});const jobs=agentJobs(s);
    jobs.configure({seats,now:()=>1000,retryDelaysMs:[60000],wait:async()=>{
      process.send('waiting');await new Promise(resolve=>setTimeout(resolve,60000));
    },model:{generate(c){
      if(c.seat==='red:hq')throw new RuntimeError('AGENT_MODEL_TIMEOUT','模拟中断');return reply(c);
    }}});
    jobs.start(s.authenticate(TOKENS.host),input);`;
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script, e.saveDir, logDir], { stdio: ['ignore','inherit','inherit','ipc'] });
  t.after(() => {
    if (proc.exitCode === null && !proc.killed) proc.kill();
  });
  // 等到子进程确实进入退避，避免在最后一次写锁尚未释放时终止。
  assert.equal((await once(proc, 'message', { signal: AbortSignal.timeout(10000) }))[0], 'waiting');
  const job = await e.until((j) => j.progress[1]!.receipts.some((id) => id.includes('-confirm:')));
  assert.equal(job.progress[0]!.nextAt, 61000);
  const exit = once(proc, 'exit');
  proc.kill('SIGKILL');
  await exit;
  let now = 21000;
  const waits: number[] = [];
  const config = {
    seats,
    now: () => now,
    model: { generate: reply },
    wait: async (ms: number) => {
      waits.push(ms);
      now += ms;
    },
  };
  next.configure(config);
  rival.configure(config);
  const done = await e.until(ended);
  assert.equal(done.status, 'finished');
  assert.deepEqual(waits, [40000]);
  assert.equal(done.calls, 5);
  assert.equal(done.progress[1]!.calls, 2);
  assert.equal(done.progress[0]!.retries, 1);
  const receipts = service.store.readRound(0)!.receipts;
  assert.equal(Object.keys(receipts).filter((k) => k.includes('-confirm:')).length, 2);
  for (const p of done.progress) for (const id of p.receipts) assert.ok(receipts[id]);
  for (const seat of e.scenario.meta.seats) {
    if (seats.some((s) => s.seat === seat)) continue;
    service.assignParticipant(e.host, {
      operationId: `assign-${seat}`,
      participantId: `dm-${seat.replace(':', '-')}`,
      role: 'dm',
      seat,
      displayName: seat,
      kind: 'human',
      credential: seatToken(seat),
    });
    const dm = service.authenticate(seatToken(seat));
    const order = service.actionRecord(dm, {
      operationId: `record-${seat}`,
      stage: 'recon',
      seat,
      candidate: { kind: 'none' },
    });
    service.actionConfirm(dm, { operationId: `ack-${seat}`, intakeId: order.intakeId, expectedVersion: 1 });
  }
  service.freezeRecon(e.host, { operationId: 'freeze' });
  const publish = () => service.publishRecon(e.host, { operationId: 'publish', referee: allNoneReconReferee(0) });
  publish();
  publish();
  assert.equal(service.store.readRound(0)!.phase, 'orders_intake');
  assert.equal(service.store.readRound(0)!.receipts.publish?.method, 'recon_publish');
  const report = await diagnosticReport(logDir, done.campaignId, new URLSearchParams(), 'export');
  assert.equal(report.stats.calls, done.calls);
  assert.equal(report.records.filter((r) => r.event === 'recon.published').length, 1);
  assert.equal(report.records.filter((r) => r.event === 'agent.request.failed').length, 1);
});
