import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSeats } from '../../src/model/types.js';
import { DecisionRuntimeService } from '../../src/runtime/service.js';
import { loadScenario } from '../../src/scenario/index.js';
import { initializeStore } from '../../src/storage/campaign-store.js';
import { makeTempDir } from '../helpers.js';

test('正式剧本的全部席位均可提交侦察意图，审核名单与剧本一致', async () => {
  const { meta, openingState } = loadScenario();
  const expected = [...meta.seats].sort();
  assert.deepEqual([...activeSeats(openingState.formations)].sort(), expected);
  const saveDir = makeTempDir('formal-intents');
  initializeStore(saveDir, openingState);
  const service = new DecisionRuntimeService({ saveDir });
  const credential = 'formal-host-token-0123456789';
  service.bootstrapHost({ id: 'host-1', credential });
  const host = service.authenticate(credential);
  service.openRound(host, { operationId: 'formal-open' });
  for (const seat of meta.seats) {
    const result = await service.submitCommandIntent(host, {
      operationId: `formal-intent-${seat}`,
      stage: 'recon', seat, originalText: '暂不主动侦察', candidate: { kind: 'none' },
    });
    assert.equal(result.seat, seat);
    assert.equal(result.status, 'awaiting_confirmation');
  }
  const review = service.reviewCommandIntents(host, { includePreview: false });
  assert.deepEqual([...review.seats].sort(), expected);
  assert.deepEqual(review.intents.map(item => item.seat).sort(), expected);
});
