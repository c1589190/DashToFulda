// 正式剧本、独立工作档、固定测试命令。无需外部模型或现有战局凭据。
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { openGame, readStartup } from '../dist/src/config/startup.js';
import { activeSeats } from '../dist/src/model/types.js';
import { loadOfficialState } from '../dist/src/runtime/core.js';
import { ensureDecisionRuntimeHost } from '../dist/src/runtime/service.js';
import { listenViewerServer } from '../dist/src/viewer/server.js';
import { RECON_RULES, allNoneReconReferee } from '../dist/tests/runtime-helpers.js';

const config = readStartup();
mkdirSync('.runtime', { recursive: true });
const saveDir = resolve(mkdtempSync('.runtime/fulda-review-'), 'game');
const game = openGame(config, saveDir);
const state = loadOfficialState(saveDir);
if (state.campaignId !== 'fulda-1980') throw Error('此演示需要富尔达 1980 剧本');
const hostToken = randomUUID();
const runtime = ensureDecisionRuntimeHost({ saveDir, hostToken });
const host = runtime.authenticate(hostToken);
const actors = new Map();
for (const seat of activeSeats(state.formations)) {
  const credential = randomUUID();
  runtime.assignParticipant(host, {
    operationId: `assign-${seat}`, participantId: `test-${seat.replace(':', '-')}`,
    displayName: `演示 ${seat}`, kind: 'human', role: 'dm', seat, credential,
  });
  actors.set(seat, runtime.authenticate(credential));
}

runtime.openRound(host, { operationId: 'open', reconRules: RECON_RULES });
for (const [seat, actor] of actors) {
  const record = runtime.actionRecord(actor, {
    operationId: `recon-${seat}`, stage: 'recon', seat, candidate: { kind: 'none' },
  });
  runtime.actionConfirm(actor, {
    operationId: `confirm-${seat}`, intakeId: record.intakeId, expectedVersion: 1,
  });
}
runtime.freezeRecon(host, { operationId: 'freeze' });
runtime.publishRecon(host, { operationId: 'publish', referee: allNoneReconReferee(0) });

for (const [seat, id, lon, lat] of [
  ['blue:fulda', 'NATO-11ACR', 6.3, 50.7],
  ['red:fulda', 'WP-79GTD', 10.5, 50.8],
  ['blue:south', 'NATO-2ACR', 10.85, 49.48],
]) {
  const unit = state.units[id];
  const to = { lon, lat };
  const intent = await runtime.submitCommandIntent(actors.get(seat), {
    operationId: `order-${seat}`, seat, stage: 'orders',
    originalText: `演示指令：${unit.name} 沿铺装道路以 40 公里/小时向 (${lon}, ${lat}) 机动。`,
    candidate: {
      kind: 'command', publicIntent: 'redeploy', units: [id],
      actions: [{
        actionId: `move-${id}`, type: 'move', targetUnitIds: [id],
        parameters: { to, route: [unit.location, to], baseSpeedKmPerHour: 40, terrain: 'paved' },
      }],
    },
  });
  const preview = runtime.previewCommand(host, { intentId: intent.intentId });
  if (intent.status !== 'awaiting_confirmation' || preview.status !== 'ready') {
    throw Error(`${seat} 演示命令未通过预演，状态 ${preview.status}`);
  }
}

const server = await listenViewerServer({
  saveDir, runtime, host: '127.0.0.1', port: Number(process.env.PORT ?? 0),
  terrainDir: resolve(config.assetsDir, 'terrain'), scenarioDir: resolve(config.assetsDir, 'scenario'),
});
console.log(`${game.name} · H+${game.hour} · ${server.url}`);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
