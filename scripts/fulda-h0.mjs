import { DecisionRuntimeService } from '../dist/src/runtime/service.js';
import { listenViewerServer } from '../dist/src/viewer/server.js';
import { createR2CampaignSample, openR2Round, publishR2Recon, submitR2Order } from '../dist/tests/r2-campaign-helpers.js';
import { a, b } from '../dist/tests/r2-isolated-helpers.js';
import { verifyAtlas } from './fulda-atlas.mjs';
import { loadPublishedChain } from '../dist/src/storage/campaign-store.js';

function controlled() {
  const env = createR2CampaignSample({ fuldaH0: true });
  const { service, host, seatIds, principals } = env;
  openR2Round(service, host, 0);
  for (const seat of seatIds) submitR2Order(service, principals[seat], seat, 0, 'recon');
  publishR2Recon(service, host, 0);
  for (const seat of seatIds) submitR2Order(service, principals[seat], seat, 0, 'orders',
    seat === 'blue:fulda' ? { actionId: 'march', type: 'move', targetUnit: a,
      parameters: { routeLaneIds: ['blue-route-1'], engagementAuthorization: 'active', objectiveIds: ['blue-goal'] } } :
    seat === 'red:fulda' ? { actionId: 'guard', type: 'delay', targetUnit: b, parameters: { delaySeconds: 60 } } : undefined);
  service.freezeOrders(host, { operationId: 'freeze-orders-0' });
  const trial = service.runTrial(host, { operationId: 'trial-0', refereeInput: env.referee(0) });
  if (trial.status !== 'completed' || service.store.readTrial(0, trial.trialId).result.r2.engagements.length !== 1)
    throw Error(trial.errorCode ?? '未产生预期的单场战斗');
  service.signTrial(host, { operationId: 'sign-0' });
  service.publishRound(host, { operationId: 'publish-0' });
  service.upgradeTimeline(host, { operationId: 'timeline-0' });
  return env.saveDir;
}

const atlasDir = verifyAtlas();
if (process.argv[2] !== '--controlled') throw Error('单场复盘使用 --controlled；真实决策请使用 fulda-round.mjs');
const saveDir = controlled();
const history = loadPublishedChain(saveDir).rounds[0]?.history;
if (history?.openingHour !== 0 || history.closingHour !== 4 || history.rulesVersion !== 'R2') throw Error('需要 H+0 → H+4 已发布的 R2 演练');
const runtime = new DecisionRuntimeService({ saveDir });
const viewer = await listenViewerServer({ saveDir, runtime, atlasDir, host: '127.0.0.1', port: 0 });
console.log('受控单场交战', `H+0 → H+4 · 交战 ${history.r2.engagements.length} 场`, viewer.url);
