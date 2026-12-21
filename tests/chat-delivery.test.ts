import test from 'node:test';
import assert from 'node:assert/strict';
import { RECON_RULES, setupRuntime } from './runtime-helpers.js';

test('长点名分批投递，读取游标不越过未展示的点名', () => {
  const { service, host, principals } = setupRuntime('chat-batch');
  service.openRound(host, { operationId: 'open', reconRules: RECON_RULES });
  const sender = principals['blue:fulda']!;
  const receiver = principals['blue:hq']!;
  for (const operationId of ['first', 'second']) {
    service.chatSend(sender, { operationId, text: '@blue:hq ' + '报'.repeat(9000) });
  }
  const first = service.getSeatChatContext(receiver);
  assert.equal(first.readThrough, 1);
  assert.equal(first.truncated, true);
  assert.equal(first.recent[0]?.sequence, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(first.recent)) <= 8000);
  service.chatMarkRead(receiver, { operationId: 'ack', lastReadSequence: first.readThrough });
  const next = service.getSeatChatContext(receiver);
  assert.equal(next.mentioned, true);
  assert.equal(next.recent[0]?.sequence, 2);
  assert.deepEqual(service.chatRead(receiver, { afterSequence: 0, unreadOnly: true }).messages.map(m => m.sequence), [2]);
  assert.equal(service.chatHistory(receiver, { openingHour: 4 }).rounds.length, 0);
  assert.equal(service.chatMarkRead(receiver, { operationId: 'ack2', lastReadSequence: 2 }).counts.updated, 1);
});

test('同一参与者换任后不能重放原任职的发言收据', () => {
  const { service, host, principals } = setupRuntime('chat-replay');
  service.openRound(host, { operationId: 'open', reconRules: RECON_RULES });
  const sender = principals['blue:fulda']!;
  const input = { operationId: 'send', text: '蓝方消息' };
  service.chatSend(sender, input);
  service.assignParticipant(host, { operationId: 'replace', participantId: 'next-dm',
    displayName: '新任', role: 'dm', seat: 'blue:fulda', kind: 'human' });
  service.assignParticipant(host, { operationId: 'reassign', participantId: sender.participantId,
    displayName: '调任', role: 'dm', seat: 'red:fulda', kind: 'human' });
  assert.throws(() => service.chatSend(sender, input), { code: 'OPERATION_CONFLICT' });
  assert.equal(service.chatRead(sender).messages.length, 0);
});
