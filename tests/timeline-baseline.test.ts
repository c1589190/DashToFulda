import test from "node:test";
import assert from "node:assert/strict";
import { loadPublishedChain } from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";
import { createTimelineSave } from "./timeline-helpers.js";

test("时间线基线：H+16/H+20/H+24 合成历史保留冻结摘要与可核对的期初余额", () => {
  const fixture = createTimelineSave("timeline-baseline");
  const chain = loadPublishedChain(fixture.saveDir);
  assert.equal(chain.openingState.hour, 16);
  assert.equal(chain.pointer.hour, 24);
  assert.equal(chain.rounds.length, 2);

  const [round1, round2] = chain.rounds;
  assert.equal(round1!.history.openingHour, 16);
  assert.equal(round1!.history.closingHour, 20);
  assert.equal(round2!.history.openingHour, 20);
  assert.equal(round2!.history.closingHour, 24);

  // 冻结原令摘要可复核，且逐轮绑定各自期初状态。
  assert.equal(round1!.history.ordersDigest, fixture.frozenOrdersDigests[0]);
  assert.equal(round2!.history.ordersDigest, fixture.frozenOrdersDigests[1]);
  assert.equal(round1!.history.openingDigest, digestOf(chain.openingState));
  assert.equal(round2!.history.openingDigest, digestOf(round1!.history.stateAfter));
  for (const round of chain.rounds) {
    assert.equal(round.history.signature.digest, round.history.digest);
    assert.equal(round.history.frozenOrders.campaignId, "fulda-synthetic-1980");
    const seats = Object.keys(round.history.frozenOrders.decisions);
    assert.equal(seats.length, 8, "冻结命令覆盖全部启用席位");
    for (const decision of Object.values(round.history.frozenOrders.decisions)) {
      assert.equal(typeof decision.orderDigest, "string");
      assert.equal(decision.orderDigest!.length, 64);
    }
  }

  // 期初与期末余额可核对：H+16 蓝方 30 人/10 坦克；H+20 扣 3 人/1 坦克；H+24 保持 H+20。
  const h16 = chain.openingState.units;
  assert.deepEqual(
    { personnel: h16["blue-11acr"]!.personnel, tank: h16["blue-11acr"]!.equipment.tank },
    { personnel: 30, tank: 10 },
  );
  assert.equal(h16["blue-11acr"]!.losses.personnel, 0);
  const h20 = round1!.history.stateAfter.units;
  assert.equal(h20["blue-11acr"]!.personnel, 27);
  assert.equal(h20["blue-11acr"]!.equipment.tank, 9);
  assert.equal(h20["blue-11acr"]!.losses.personnel, 3);
  assert.deepEqual(h20["blue-11acr"]!.losses.equipment, { tank: 1 });
  const h24 = round2!.history.stateAfter.units;
  assert.equal(h24["blue-11acr"]!.personnel, 27);
  assert.equal(h24["blue-11acr"]!.equipment.tank, 9);
  assert.equal(round2!.history.stateAfter.hour, 24);
  assert.equal(round2!.history.r1, undefined);
});
