import test from 'node:test';
import assert from 'node:assert/strict';
import { jobFixture, input, seats, reply } from './job-fixture.js';
import { JobStore } from '../src/runtime/agent-job-store.js';
import { agentJobs } from '../src/runtime/agent-jobs.js';
import { RuntimeError } from '../src/runtime/errors.js';
import { writeJsonAtomic } from '../src/storage/io.js';

test('每次重试前复核暂停、撤权与正式节点，无模型工作台不发起请求', async (t) => {
  for (const action of ['pause', 'revoke', 'switch']) {
    const e = jobFixture();
    t.after(() => e.jobs.stopPolling());
    const store = new JobStore(e.service.store.rootDir);
    let calls = 0,
      now = 100;
    e.jobs.configure({
      seats: seats.slice(0, 1),
      now: () => now,
      retryDelaysMs: [10],
      wait: async (ms) => {
        now += ms;
        if (action === 'pause')
          e.service.controlActivity(e.host, { operationId: 'pause', action: 'pause', stage: 'recon', reason: '测试' });
        if (action === 'revoke')
          e.service.revokeParticipant(e.host, { operationId: 'revoke', participantId: 'dm-red-hq', reason: '测试' });
        if (action === 'switch') e.service.upgradeTimeline(e.host, { operationId: 'change-head' });
      },
      model: {
        generate() {
          calls++;
          throw new RuntimeError('AGENT_MODEL_TIMEOUT', '模拟超时');
        },
      },
    });
    e.jobs.start(e.host, input);
    const job = await e.until((j) => j.status === 'paused');
    assert.equal(calls, 1, action);
    const viewer = agentJobs(e.restart());
    viewer.resumePending();
    assert.equal(store.read('run').version, job.version);
    if (action === 'switch') assert.equal(job.errorCode, 'STALE_OPENING');
  }
});

test('写入后中断由通信和命令收据核对，不确定的写入禁止重发', async (t) => {
  const e = jobFixture();
  t.after(() => e.jobs.stopPolling());
  const store = new JobStore(e.service.store.rootDir);
  e.jobs.configure({
    seats: seats.slice(0, 1),
    model: {
      generate(c) {
        return { ...reply(c), ...(c.mode === 'deliberate' ? { chat: [{ text: '合成消息', key: 'one' }] } : {}) };
      },
    },
  });
  e.jobs.start(e.host, input);
  const job = await e.until((j) => j.status === 'finished');
  const round = e.service.store.readRound(0)!;
  const { readChatRound } = await import('../src/runtime/chat-store.js');
  const chat = readChatRound(e.service.store, job.campaignId, 0, e.now());
  for (const isChat of [true, false]) {
    const receipts = isChat ? chat.receipts : round.receipts;
    const id = Object.keys(receipts).find((k) => k.includes(isChat ? ':chat:' : '-confirm:'))!;
    assert.ok(id);
    const p = job.progress[0]!;
    job.status = 'paused';
    p.status = 'applying';
    p.receipts = p.receipts.filter((r) => r !== id);
    p.pending = { id, digest: receipts[id]!.requestDigest, chat: isChat };
    writeJsonAtomic(store.path('run'), job);
    const recovered = e.jobs.act(e.host, 'run', job.version, 'check');
    assert.equal(recovered.status, 'finished');
    assert.equal(recovered.progress[0]?.receipts.filter((k) => k === id).length, 1);
    assert.equal(recovered.calls, 2);
    p.pending.digest = 'unknown';
    writeJsonAtomic(store.path('run'), job);
    assert.throws(() => e.jobs.act(e.host, 'run', job.version, 'retry'), { code: 'AGENT_WRITE_UNKNOWN' });
  }
});
