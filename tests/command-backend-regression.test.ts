import { FIXTURE_SEATS } from "./fixture-scenario.js";
import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentToolRuntime, DEFAULT_COMMAND_TOOL_BUDGET } from '../src/runtime/agent-tool-executor.js';
import { buildPreviewPerspective } from '../src/runtime/command-preview-perspective.js';
import { loadOfficialState } from '../src/runtime/core.js';
import { hashFiles } from './helpers.js';
import { TOKENS, openOrdersStage, setupRuntime } from './runtime-helpers.js';

const seat = 'blue:fulda';
const stage = 'orders';
const hold = { kind: 'hold', units: [] };
test('全席预演绑定本轮已发布侦察，成功试算不生成任何正式或工作记录', async () => {
  const env = setupRuntime('command-all-seats');
  const { service } = openOrdersStage(env);
  const seats = service.reviewCommandIntents(env.host).availableSeats;
  for (const current of seats) {
    await service.submitCommandIntent(env.principals[current]!, {
      operationId: `hold-${current}`, seat: current, stage, candidate: hold,
    });
  }
  const refereeInput = structuredClone(env.scenario.rounds[0]!.referee);
  refereeInput.ground.movements = [];
  refereeInput.ground.engagements = [];
  refereeInput.strikes = [];
  refereeInput.air.shares = [];
  const before = hashFiles(env.saveDir);
  const result = service.previewCommandGroup(env.host, { scope: 'campaign', stage, refereeInput });
  assert.equal(result.members.length, FIXTURE_SEATS.length);
  assert.deepEqual(result.missing, []);
  assert.equal(result.status, 'ready');
  assert.deepEqual(hashFiles(env.saveDir), before);
});

const denied = { code: 'PERMISSION_DENIED' };

test('仅写 GA 的通用收据与提交响应同样脱敏，撤权后不能查询', async () => {
  const env = setupRuntime('command-receipt-scope');
  const { service } = openOrdersStage(env);
  const { delegation } = service.grantDelegation(env.host, {
    operationId: 'grant', delegateParticipantId: 'ga-1', seats: [seat], permissions: ['action.record'],
  });
  const ga = env.principals.ga!;
  const key = { operationId: 'write-only' };
  const submitted = await service.submitCommandIntent(ga, {
    ...key, seat, stage, originalText: '合成原文', candidate: hold,
  });
  const receipt = service.getOperationReceipt(ga, key);
  assert.equal(JSON.stringify(receipt).includes('合成原文'), false);
  assert.deepEqual(receipt.result, submitted);
  service.revokeDelegation(env.host, { operationId: 'revoke', delegationId: delegation.delegationId });
  assert.throws(() => service.getOperationReceipt(ga, key), denied);
});

test('GM 代答的模型工具按目标席位限制编号查询、全局查询和联合预演', async () => {
  const env = setupRuntime('command-tools-scope');
  const { service } = openOrdersStage(env);
  const red = await service.submitCommandIntent(env.host, {
    operationId: 'red', seat: 'red:fulda', stage, candidate: hold,
  });
  const tools = new AgentToolRuntime({
    service, principal: env.host, allowedSeats: [seat], budget: DEFAULT_COMMAND_TOOL_BUDGET,
  });
  const other = { intentId: red.intentId };
  for (const [name, args] of [
    ['command_intent_get', other], ['action_get', { intakeId: red.intakeId }],
    ['command_preview', other], ['command_preview_group', { scope: 'campaign' }],
  ] as const) {
    const response = await tools.execute(name, args);
    assert.equal(response.ok, false, name);
  }
  const context = await tools.execute('get_work_context', {});
  assert.ok(context.ok);
  assert.equal(JSON.stringify(context.result).includes(red.intentId), false);
  assert.throws(() => service.validateCommandCandidate(env.host, {
    seat, stage, intakeId: red.intakeId, candidate: hold,
  }), denied);
});

test('联合预演缓存感知确认和新增排除项，并限制裁判输入', async () => {
  const env = setupRuntime('command-group-state');
  const { service } = openOrdersStage(env);
  const dm = env.principals[seat]!;
  const input = { scope: 'seat', stage, seat } as const;
  const first = await service.submitCommandIntent(dm, { operationId: 'first', seat, stage, candidate: hold });
  const pending = service.previewCommandGroup(dm, input);
  service.confirmCommandIntent(dm, {
    operationId: 'confirm', intentId: first.intentId, expectedVersion: 1,
    intentVersion: 1, contentDigest: first.contentDigest,
  });
  const confirmed = service.previewCommandGroup(dm, input);
  assert.equal(confirmed.members[0]?.status, 'confirmed');
  assert.notEqual(confirmed.selectionDigest, pending.selectionDigest);
  const second = await service.submitCommandIntent(dm, { operationId: 'second', seat, stage, originalText: '需要进一步讨论' });
  const updated = service.previewCommandGroup(dm, input);
  assert.equal(updated.excluded[0]?.intentId, second.intentId);
  assert.throws(() => service.previewCommandGroup(dm, {
    ...input, refereeInput: env.scenario.rounds[0]!.referee,
  }), denied);
  const other = await service.submitCommandIntent(dm, {
    operationId: 'another', seat, stage, candidate: { ...hold, id: 'other-hold' },
  });
  const group = service.previewCommandGroup(env.host, { scope: 'campaign', stage });
  assert.ok(group.missing.includes('orders.red:fulda'));
  const duplicate = group.conflicts.find(c => c.code === 'MULTIPLE_CONFIRMED_ORDERS');
  assert.deepEqual(duplicate?.intentIds.sort(), [first.intentId, other.intentId].sort());
});

test('部分识别只暴露已知情报代号和估计点，真实敌情变化不改变受限基线', () => {
  const env = setupRuntime('command-estimates', { withIntel: true });
  const state = loadOfficialState(env.saveDir);
  const intel = state.intelligence!;
  intel.units['blue:BL-017']!.initial.identification = 'partial';
  for (const report of intel.reports.filter(item => item.intelUnitId === 'BL-017')) {
    report.identification = 'partial';
    if (report.unitSnapshot) report.unitSnapshot.identification = 'partial';
  }
  const { auth } = env.service.authenticateDetail(env.tokens[seat]!);
  const view = buildPreviewPerspective({ state, seat, auth });
  assert.equal(view.estimates?.[0]?.id, 'BL-017');
  assert.equal(view.estimates?.[0]?.location.lon, 9.99);
  assert.equal(view.state.units['red-2nd-mech'], undefined);
  state.units['red-2nd-mech']!.location = { lon: 11, lat: 51 };
  state.formations.nodes.find(node => node.id === 'red-2nd-mech')!.name = '隐藏编制变更';
  const after = buildPreviewPerspective({ state, seat, auth });
  assert.equal(after.baselineDigest, view.baselineDigest);
  assert.deepEqual(after.estimates, view.estimates);
  env.service.grantDelegation(env.host, {
    operationId: 'context-only', delegateParticipantId: 'ga-1', seats: [seat], permissions: ['context.read'],
  });
  const ga = env.service.authenticateDetail(TOKENS.ga);
  assert.deepEqual(buildPreviewPerspective({ state, seat, auth: ga.auth }).estimates, []);
});
