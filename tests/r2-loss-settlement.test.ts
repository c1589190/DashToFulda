import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { applyR2DirectLossBatch } from "../src/deployment/r2-loss-settlement.js";
import { distributeR2IntegerLoss } from "../src/deployment/r2-loss-distribution.js";
import { applyR2SharedLossBatch, deferR2SharedLossBatch } from "../src/deployment/r2-shared-loss.js";
import { deployFormationNode, reattachFormation } from "../src/deployment/state-ops.js";
import { deploymentStrength } from "../src/deployment/strength.js";
import { ensureDeploymentDocument } from "../src/deployment/deployments.js";
import { syncUnitProjection } from "../src/deployment/projection.js";
import type { CampaignState } from "../src/model/campaign.js";
import { validateFormationTree } from "../src/formations/validate.js";
import { rawR2LossBudget, r2EffectBudget } from "../src/simulation/r2-loss-budget.js";
import { assertRetainedR2Debits, recordR2LossInputs, retainedR2Losses, type R2RetainedEffects } from "../src/simulation/r2-retention.js";
import { readJsonFile, writeJsonAtomic } from "../src/storage/io.js";
import { makeTempDir } from "./helpers.js";
import { buildTimelineRounds } from "./timeline-helpers.js";

const state = () => ({ ...buildTimelineRounds().openingState, combatRules: {
  $resource: "combat-rules" as const, version: "R2" as const, digest: "a".repeat(64), path: `resources/combat-rules/${"a".repeat(64)}.json`,
} });
const blue = "blue-11acr", red = "red-1st-armor";

function personnel(opening: CampaignState, nodeId: string) {
  return validateFormationTree(opening.formations).get(nodeId)!.direct.personnel.value!;
}

test("整数分配按稳定 ID 处理同余，封顶后再分摊，不使用闲置余额", () => {
  const source = (id: string, available: number, exposedShareSeconds = 1) => ({ id, available, exposedShareSeconds });
  assert.deepEqual(distributeR2IntegerLoss(1, [source("b", 10), source("a", 10)]), { a: 1, b: 0 });
  assert.deepEqual(distributeR2IntegerLoss(5, [source("x", 1, 100), source("y", 5, 3), source("z", 5), source("reserve", 10, 0)]),
    { x: 1, y: 3, z: 1, reserve: 0 });
  assert.throws(() => distributeR2IntegerLoss(3, [source("a", 2), source("reserve", 10, 0)]), { code: "NEEDS_RULING" });
});

test("同秒小数批 X、Y、读档再 X 不重扣，同 ID 改内容冲突", () => {
  const batch = (eventId: string, amount = 0.4) => ({ eventId, atSecond: 10, pools: [{ deploymentId: blue,
    amount, sources: [{ nodeId: blue, exposedCount: 1, exposedShareSeconds: 60 }] }] });
  const x = applyR2SharedLossBatch(state(), batch("X"));
  const y = applyR2SharedLossBatch(x.state, batch("Y"));
  const restored = JSON.parse(JSON.stringify(y.state));
  const retry = applyR2SharedLossBatch(restored, batch("X"));
  assert.equal(retry.duplicate, true);
  assert.equal(Object.values(retry.state.lossLedger!.r2Remainders!)[0]!.remainderUnits, 800000);
  assert.throws(() => applyR2SharedLossBatch(restored, batch("X", 0.5)), { code: "NEEDS_RULING" });
});

test("共享池分遣、耗尽、换装、补充、读档及归建都按稳定直属池核销", () => {
  const child = "synthetic-child";
  let current: CampaignState = state();
  current.formations.nodes.push({ id: child, parent_id: blue, name: "合成分遣", side: "blue",
    direct: { personnel: { status: "known", value: 1 }, equipment: { tank: { status: "known", value: 1 } } } });
  current = syncUnitProjection({ ...current, deployments: ensureDeploymentDocument(current) });
  const source = (nodeId: string) => ({ nodeId, exposedCount: 1, exposedShareSeconds: 60 });
  const input = (atSecond: number, deploymentId: string, amount: number, equipmentId: string, nodes: string[]) => ({
    atSecond, eventId: `shared-${atSecond}`, pools: [{ deploymentId, amount, equipmentId, sources: nodes.map(source) }],
  });
  const carry = (node: string, item = "tank") => Object.values(current.lossLedger?.r2Remainders ?? {})
    .find(row => row.poolId === node && row.item === `equipment:${item}`);
  const parentAmount = deploymentStrength(current, blue).equipment.tank!.total;
  current = applyR2SharedLossBatch(current, input(10, blue, 0.8, "tank", [child, blue])).state;
  assert.equal(carry(blue)?.remainderUnits, 400_000);
  assert.equal(carry(child)?.remainderUnits, 400_000);
  current = deployFormationNode(current, { id: "synthetic-det", nodeId: child, location: current.units[blue]!.location! });
  assert.throws(() => applyR2SharedLossBatch(current, input(20, blue, 0.7, "tank", [child])), { code: "NEEDS_RULING" });
  const first = input(20, "synthetic-det", 0.7, "tank", [child]);
  current = applyR2SharedLossBatch(current, first).state;
  assert.equal(carry(child)?.retiredUnits, 100_000);
  assert.equal(carry(child)?.remainderUnits, 0);
  assert.equal(deploymentStrength(current, "synthetic-det").equipment.tank!.total, 0);
  assert.throws(() => applyR2SharedLossBatch(current, input(30, "synthetic-det", 0.2, "tank", [child])), { code: "NEEDS_RULING" });
  const file = join(makeTempDir("shared-source-reload"), "state.json");
  writeJsonAtomic(file, current);
  current = readJsonFile<CampaignState>(file);
  assert.equal(applyR2SharedLossBatch(current, first).duplicate, true);
  assert.throws(() => applyR2SharedLossBatch(current, { ...first, pools: [] }), { code: "NEEDS_RULING" });

  // 模拟上游补充与换装写入的直属库存；战损服务只读取这份账。
  const stocks = validateFormationTree(current.formations).get(child)!.direct.equipment!;
  stocks.ifv = { status: "known", value: 1 };
  current = applyR2SharedLossBatch(current, input(30, "synthetic-det", 0.6, "ifv", [child])).state;
  assert.equal(carry(child, "ifv")?.remainderUnits, 600_000);
  validateFormationTree(current.formations).get(child)!.direct.equipment!.tank = { status: "known", value: 1 };
  current = applyR2SharedLossBatch(current, input(40, "synthetic-det", 0.5, "tank", [child])).state;
  assert.equal(carry(child)?.remainderUnits, 500_000);
  current = reattachFormation(current, "synthetic-det");
  const merged = applyR2SharedLossBatch(current, input(50, blue, 0.3, "tank", [child, blue]));
  current = merged.state;
  assert.deepEqual(merged.receipts.map(row => [row.nodeId, row.whole]), [[blue, 1], [child, 0]]);
  assert.equal((carry(child)?.remainderUnits ?? 0) + (carry(blue)?.remainderUnits ?? 0), 200_000);
  assert.equal(deploymentStrength(current, blue).equipment.tank!.total, parentAmount - 1);
  assert.equal(current.lossLedger!.records.filter(row => row.source === "r2-rules").reduce((sum, row) => sum + (row.equipment.tank ?? 0), 0), 2);
});

test('节点核损按交火时归属分池，逐级核实再分遣后直属余额，不能借用已分离子树', () => {
  let s: CampaignState = state();
  for (const [id, parent_id] of [['wing',blue],['team','wing']] as const) {
    s.formations.nodes.push({ id, parent_id, side:'blue', direct:{personnel:{status:'known',value:4}} });
  }
  s=syncUnitProjection({...s,deployments:ensureDeploymentDocument(s)});
  const original=deferR2SharedLossBatch(s,[blue]);
  const split=(current:CampaignState,id:string,source:string)=>deployFormationNode(current,{
    id,nodeId:id,location:current.units[blue]!.location!,metadata:{groundGroup:'face',groundSource:source},
  });
  const first=split(s,'wing',blue), next=deferR2SharedLossBatch(first,[blue,'wing']);
  const final=split(first,'team','wing');
  const input=(eventId:string,deploymentId:string,count:number)=>({eventId,atSecond:14400,pools:[{deploymentId,amount:1.5,
    sources:[{nodeId:'team',exposedCount:count,exposedShareSeconds:count*60}]}]});
  const old=input('old',blue,4);
  assert.throws(()=>applyR2SharedLossBatch(final,old),{code:'NEEDS_RULING'});
  assert.throws(()=>next(final,old),{code:'NEEDS_RULING'});
  const forged=structuredClone(final);
  forged.deployments!.entities.find(e=>e.id==='team')!.metadata!.groundSource=blue;
  assert.throws(()=>original(forged,old),{code:'NEEDS_RULING'});
  const paid=original(final,old);
  assert.equal(personnel(paid.state,'team'),3);
  assert.equal(paid.state.lossLedger!.records.at(-1)!.targetDeploymentId,'team');
  assert.equal(original(paid.state,old).duplicate,true);
  assert.throws(()=>next(paid.state,input('new','wing',4)),{code:'NEEDS_RULING'});
  const second=next(paid.state,input('new','wing',3));
  assert.equal(second.receipts[0]!.whole,2);
  assert.equal(second.receipts[0]!.checkpoint.remainderUnits,0);
  assert.equal(personnel(second.state,'team'),1);
  assert.equal(personnel(final,'team'),4);
});

test("保留原损失后 4 辆只剩 3 辆，下一场不能声明四辆暴露", () => {
  const initial = state();
  validateFormationTree(initial.formations).get(blue)!.direct.equipment!.tank = { status: "known", value: 4 };
  const prepared = syncUnitProjection({ ...initial, deployments: ensureDeploymentDocument(initial) });
  const pool = { deploymentId: blue, equipmentId: "tank", amount: 1, sources: [{ nodeId: blue, exposedCount: 4, exposedShareSeconds: 240 }] };
  const original = applyR2SharedLossBatch(prepared, { eventId: "source", atSecond: 60, pools: [pool] });
  const retained: R2RetainedEffects = { sourceId: "source", sourceRoundDigest: "a".repeat(64),
    choice: { targetId: "replacement", operationId: "retained", effects: ["a.losses"], reason: "合成对照" },
    lossSides: [{ deploymentId: blue, pools: recordR2LossInputs([pool]), debits: original.receipts }] };
  const pools = retainedR2Losses(retained, [{ ...pool, amount: 0.32 }]);
  const accepted = applyR2SharedLossBatch(prepared, { eventId: "replacement", atSecond: 60, pools });
  assertRetainedR2Debits(retained, accepted.receipts);
  assert.equal(deploymentStrength(prepared, blue).equipment.tank!.total, 4);
  assert.equal(deploymentStrength(accepted.state, blue).equipment.tank!.total, 3);
  assert.throws(() => applyR2SharedLossBatch(accepted.state, { eventId: "next", atSecond: 120, pools: [pool] }), { code: "NEEDS_RULING" });
  const next = applyR2SharedLossBatch(accepted.state, { eventId: "next", atSecond: 120, pools: [{ ...pool, amount: 0,
    sources: [{ nodeId: blue, exposedCount: 3, exposedShareSeconds: 180 }] }] });
  assert.equal(deploymentStrength(next.state, blue).equipment.tank!.total, 3);
});

test("保留规则损失不吞小数：按新线余量核算，改变整数损失时待裁", () => {
  const initial = state();
  const pool = { deploymentId: blue, equipmentId: "tank", amount: 0.4, sources: [{ nodeId: blue, exposedCount: 4, exposedShareSeconds: 240 }] };
  const original = applyR2SharedLossBatch(initial, { eventId: "old", atSecond: 60, pools: [pool] });
  const keep: R2RetainedEffects = { sourceId: "old", sourceRoundDigest: "a".repeat(64),
    choice: { targetId: "new", operationId: "keep", effects: ["a.losses"], reason: "保留原场次" },
    lossSides: [{ deploymentId: blue, pools: recordR2LossInputs([pool]), debits: original.receipts }] };
  const branch = (amount: number) => applyR2SharedLossBatch(initial, { eventId: "first", atSecond: 30, pools: [{ ...pool, amount }] }).state;
  const selected = retainedR2Losses(keep, [{ ...pool, amount: 0.1 }]);
  const input = { eventId: "new", atSecond: 60, pools: selected };
  const next = applyR2SharedLossBatch(branch(0.3), input);
  assert.equal(next.receipts[0]!.checkpoint.remainderUnits, 700000);
  assert.equal(next.receipts[0]!.whole, 0);
  assert.equal(next.receipts[0]!.source, "retained");
  assert.equal(applyR2SharedLossBatch(structuredClone(next.state), input).duplicate, true);
  assert.throws(() => applyR2SharedLossBatch(branch(0.7), input), { code: "NEEDS_RULING" });
  assert.throws(() => retainedR2Losses(keep, []), { code: "NEEDS_RULING" });
});

test("同一型号五次 0.23 仅核销一件、结转 0.15，读盘及重试不重扣", () => {
  let working: CampaignState = state();
  const initial = validateFormationTree(working.formations).get(blue)!.direct.equipment!.tank!.value!;
  const file = join(makeTempDir("loss-remainder"), "isolated-state.json");
  for (let sequence = 1; sequence <= 5; sequence++) {
    const input = { eventId: `event-${sequence}`, atSecond: sequence * 14_400,
      budgets: [{ nodeId: blue, equipmentId: "tank", sequence, amount: 0.23 }] };
    const result = applyR2DirectLossBatch(working, input);
    assert.equal(result.receipts[0]!.whole, sequence === 5 ? 1 : 0);
    writeJsonAtomic(file, result.state);
    working = readJsonFile<CampaignState>(file);
    const retry = applyR2DirectLossBatch(working, input);
    assert.equal(retry.state, working);
    assert.equal(retry.receipts[0]!.apply, false);
    assert.throws(() => applyR2DirectLossBatch(working, { ...input, budgets: [{ ...input.budgets[0]!, amount: 0.24 }] }), { code: "NEEDS_RULING" });
  }
  assert.equal(validateFormationTree(working.formations).get(blue)!.direct.equipment!.tank!.value, initial - 1);
  assert.equal(Object.values(working.lossLedger!.r2Remainders!)[0]!.remainderUnits, 150_000);
  assert.equal(working.lossLedger!.records.filter(record => record.source === "r2-rules").length, 1);
});

test("双方暴露 32 人，小胜损失 1/3 与余量 0.84/0.68；第二区超额时整批不生效", () => {
  const effects = r2EffectBudget("a-limited");
  assert.deepEqual([effects.a.organization, effects.b.organization], [10, 20]);
  assert.deepEqual(r2EffectBudget("b-limited"), { a: effects.b, b: effects.a });
  const initial = state();
  const raw = (id: string, rate: number) => rawR2LossBudget([{ id, exposure: 32, categoryFactor: 1 }], rate, 1.15)[id]!;
  const input = { eventId: "shared-rd100", atSecond: 3_600, budgets: [
    { nodeId: blue, sequence: 1, amount: raw(blue, effects.a.lossRate) },
    { nodeId: red, sequence: 1, amount: raw(red, effects.b.lossRate) },
  ] };
  const settled = applyR2DirectLossBatch(initial, input);
  assert.equal(personnel(settled.state, blue), personnel(initial, blue) - 1);
  assert.equal(personnel(settled.state, red), personnel(initial, red) - 3);
  assert.deepEqual(Object.fromEntries(settled.receipts.map(row => [row.nodeId, row.checkpoint.remainderUnits])), { [blue]: 840_000, [red]: 680_000 });
  assert.equal(applyR2DirectLossBatch(settled.state, { ...input, budgets: [...input.budgets].reverse() }).state, settled.state);
  assert.throws(() => applyR2DirectLossBatch(settled.state, { ...input, budgets: input.budgets.slice(0, 1) }), { code: "NEEDS_RULING" });
  const focused = rawR2LossBudget([
    { id: "in", exposure: 10, categoryFactor: 1, focusWeight: 3 },
    { id: "other", exposure: 10, categoryFactor: 1 },
    { id: "idle", exposure: 0, categoryFactor: 2, focusWeight: 10 },
  ], 0.1, 1);
  assert.deepEqual(focused, { in: 1.5, other: 0.5, idle: 0 });
  const before = structuredClone(initial);
  assert.throws(() => applyR2DirectLossBatch(initial, { ...input, budgets: [input.budgets[0]!, { ...input.budgets[1]!, amount: 1e6 }] }), { code: "NEEDS_RULING" });
  assert.deepEqual(initial, before);
});
