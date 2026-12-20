// 独立合成局。只使用测试身份与合成数据，不调用外部服务。
import { setupRuntime, RECON_RULES, allNoneReconReferee } from '../dist/tests/runtime-helpers.js';
import { SEAT_IDS } from '../dist/src/model/types.js';
import { listenViewerServer } from '../dist/src/viewer/server.js';

const { service, host, principals, saveDir } = setupRuntime('review-demo', { eightSeats: true });
service.openRound(host, { operationId: 'open', reconRules: RECON_RULES });
for (const seat of SEAT_IDS) {
  const intent = await service.submitCommandIntent(principals[seat], {
    operationId: `recon-${seat}`, seat, stage: 'recon', candidate: { kind: 'none' },
  });
  service.confirmCommandIntent(principals[seat], {
    operationId: `check-${seat}`, intentId: intent.intentId, expectedVersion: 1, contentDigest: intent.contentDigest,
  });
}
service.freezeRecon(host, { operationId: 'freeze' });
service.publishRecon(host, { operationId: 'publish', referee: allNoneReconReferee(0) });
const move = lon => {
  const to = { lon, lat: 50.6 };
  return { kind: 'command', publicIntent: 'redeploy', units: ['blue-11acr'],
    actions: [{ actionId: 'move-01', type: 'move', targetUnitIds: ['blue-11acr'],
      parameters: { to, route: [{ lon: 9.64, lat: 50.56 }, to], baseSpeedKmPerHour: 40, terrain: 'paved' } }] };
};
const seat = 'blue:fulda';
const original = await service.submitCommandIntent(principals[seat], {
  operationId: 'original', stage: 'orders', seat, originalText: '第 11 装甲骑兵团向西机动至东经 8.1°。', candidate: move(8.1),
});
await service.updateCommandIntent(principals[seat], {
  operationId: 'revise', intentId: original.intentId, expectedVersion: 1,
  originalText: '第 11 装甲骑兵团沿铺装道路向西机动至东经 6.2°、北纬 50.6°，未完成路程留待下轮。', candidate: move(6.2),
});
for (const key of SEAT_IDS.filter(item => item !== seat && item !== 'red:fulda')) {
  const intent = await service.submitCommandIntent(principals[key], {
    operationId: `hold-${key}`, seat: key, stage: 'orders',
    ...(key === 'red:northag' ? { originalText: '原地待命' } : { candidate: { kind: 'hold', units: [],
      ...(key === 'blue:hq' ? { airOrders: [{ shareId: 'cap', baseId: 'blue-fulda-ab', theater: 'fulda', mission: 'cap', sorties: 2 }] } : {}) } }),
  });
  service.confirmCommandIntent(principals[key], {
    operationId: `confirm-${key}`, intentId: intent.intentId, expectedVersion: 1, contentDigest: intent.contentDigest,
  });
}
const server = await listenViewerServer({ saveDir, runtime: service, host: '127.0.0.1', port: Number(process.env.PORT ?? 0),
  terrainDir: 'assets/terrain', scenarioDir: 'assets/scenario' });
console.log(server.url);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
