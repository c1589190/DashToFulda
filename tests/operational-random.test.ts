import test from "node:test";
import assert from "node:assert/strict";
import {
  applyLoss,
  deployFormationNode,
  getDeploymentStrength,
  listIndependentDeployments,
  reattachFormation,
  validateOperationalConsistency,
  type DeploymentError,
} from "../src/deployment/index.js";
import {
  initializeStore,
  loadPublishedCampaign,
} from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";
import { smallCampaignState } from "./deployment-fixture.js";
import {
  deployedTotals,
  expectDeploymentError,
  ledgerTotals,
  snapshot,
  unitsTotals,
  type Totals,
} from "./deployment-helpers.js";
import { makeTempDir } from "./helpers.js";

function nextRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function subtractTotals(left: Totals, right: Totals): Totals {
  const equipment: Record<string, number> = {};
  const keys = new Set([...Object.keys(left.equipment), ...Object.keys(right.equipment)]);
  for (const key of [...keys].sort()) {
    const value = (left.equipment[key] ?? 0) - (right.equipment[key] ?? 0);
    assert.ok(value >= 0, `装备 ${key} 余额不应为负`);
    if (value !== 0) equipment[key] = value;
  }
  return { personnel: left.personnel - right.personnel, equipment };
}

function checkInvariants(
  state: ReturnType<typeof smallCampaignState>,
  initial: Totals,
  log: string[],
): void {
  const suffix = `\n操作序列:\n${log.join("\n")}`;
  const report = validateOperationalConsistency(state);
  assert.equal(report.ok, true, `一致性校验失败${suffix}`);
  const deployed = deployedTotals(state);
  assert.deepEqual(deployed, subtractTotals(initial, ledgerTotals(state)), `总兵力/装备不守恒${suffix}`);
  assert.deepEqual(report.deployedStrength, { ...deployed, complete: true }, `报告总量不一致${suffix}`);
  assert.deepEqual(unitsTotals(state), deployed, `投影总量不一致${suffix}`);
}

test("H4 固定随机种子连续操作：拆分、归建、损失、错误请求与恢复全程守恒", () => {
  const random = nextRandom(0x5eedc0de);
  let state = smallCampaignState();
  const initial = deployedTotals(state);
  const log: string[] = [];
  let acceptedSplits = 0;
  let acceptedReattaches = 0;
  let acceptedLosses = 0;
  let rejectedSplits = 0;
  let rejectedLosses = 0;
  let duplicateRejections = 0;
  let restored = false;
  const rootId = state.formations.root_id;

  const pick = <T,>(items: T[]): T => items[Math.floor(random() * items.length)]!;
  for (let step = 0; step < 42; step += 1) {
    const beforeObject = state;
    const before = snapshot(state);
    const roll = Math.floor(random() * 6);
    let action = "";
    try {
      if (roll === 0 || roll === 1) {
        const nodes = state.formations.nodes.filter(
          (node) => node.direct.personnel.status !== "unknown" && (node.direct.personnel.value ?? 0) >= 1,
        );
        const node = pick(nodes);
        const equipmentEntries = Object.entries(node.direct.equipment ?? {}).filter(
          ([, quantity]) => (quantity.status === "known" || quantity.status === "estimated") && (quantity.value ?? 0) >= 1,
        );
        const equipment = equipmentEntries.length > 0 && random() < 0.5
          ? { [pick(equipmentEntries)[0]]: 1 }
          : undefined;
        action = `applyLoss direct node=${node.id} equipment=${JSON.stringify(equipment ?? {})}`;
        log.push(`${step}: ${action}`);
        const next = applyLoss(state, {
          id: `rnd-${step}`,
          formationNodeId: node.id,
          personnel: 1,
          ...(equipment ? { equipment } : {}),
        });
        state = next.state;
        acceptedLosses += 1;
      } else if (roll === 2) {
        const entity = pick(listIndependentDeployments(state));
        const summary = getDeploymentStrength(state, entity.id);
        if (summary.personnel.total < 1 || !summary.complete) {
          action = `skip aggregate loss entity=${entity.id}`;
          log.push(`${step}: ${action}`);
          continue;
        }
        action = `applyLoss aggregate deployment=${entity.id}`;
        log.push(`${step}: ${action}`);
        state = applyLoss(state, {
          id: `rnd-${step}`,
          deploymentId: entity.id,
          personnel: 1,
        }).state;
        acceptedLosses += 1;
      } else if (roll === 3) {
        const anchors = new Set(listIndependentDeployments(state).map((entity) => entity.formationNodeId));
        const candidates = state.formations.nodes.filter((node) => !anchors.has(node.id));
        const node = pick(candidates);
        action = `deploy id=rnd-det-${step} node=${node.id}`;
        log.push(`${step}: ${action}`);
        try {
          state = deployFormationNode(state, {
            id: `rnd-det-${step}`,
            nodeId: node.id,
            location: { lon: 9 + step * 0.01, lat: 50 + step * 0.01 },
          });
          acceptedSplits += 1;
        } catch (error) {
          const deploymentError = error as DeploymentError;
          if (deploymentError.code !== "UNRESOLVED_AGGREGATE_LOSS" && deploymentError.code !== "DUPLICATE_DEPLOYMENT") {
            throw error;
          }
          rejectedSplits += 1;
          assert.equal(snapshot(state), before, `拒绝拆分改变了状态${action}`);
          assert.equal(snapshot(beforeObject), before, `拒绝拆分污染了原输入${action}`);
          log.push(`${step}: rejected ${deploymentError.code}`);
        }
      } else if (roll === 4) {
        const candidates = listIndependentDeployments(state).filter(
          (entity) => entity.formationNodeId !== rootId,
        );
        if (candidates.length === 0) {
          action = "skip reattach no non-root entity";
          log.push(`${step}: ${action}`);
          continue;
        }
        const entity = pick(candidates);
        action = `reattach deployment=${entity.id} node=${entity.formationNodeId}`;
        log.push(`${step}: ${action}`);
        state = reattachFormation(state, entity.id);
        acceptedReattaches += 1;
      } else {
        if (random() < 0.5) {
          const entity = pick(listIndependentDeployments(state));
          action = `invalid over-loss deployment=${entity.id}`;
          log.push(`${step}: ${action}`);
          expectDeploymentError(
            () => applyLoss(state, { deploymentId: entity.id, personnel: 999999 }),
            "LOSS_EXCEEDS_AVAILABLE",
          );
          rejectedLosses += 1;
          assert.equal(snapshot(state), before, `超额损失改变了状态${action}`);
        } else {
          const records = state.lossLedger?.records ?? [];
          if (records.length === 0) {
            action = "skip duplicate no records";
            log.push(`${step}: ${action}`);
            continue;
          }
          const record = pick(records);
          action = `duplicate loss id=${record.id}`;
          log.push(`${step}: ${action}`);
          expectDeploymentError(
            () => applyLoss(state, { id: record.id, formationNodeId: "co1", personnel: 0 }),
            "DUPLICATE_LOSS",
          );
          duplicateRejections += 1;
          assert.equal(snapshot(state), before, `重复损失改变了状态${action}`);
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("DeploymentError")) {
        assert.fail(`${action} 抛出非预期错误：${error.message}\n操作序列:\n${log.join("\n")}`);
      }
      throw error;
    }
    assert.equal(snapshot(beforeObject), before, `操作污染了原输入状态${action}`);
    if (state !== beforeObject) {
      assert.equal(validateOperationalConsistency(state).ok, true, `状态不一致${action}`);
    }
    checkInvariants(state, initial, log);
    if (!restored && step === 21) {
      const saveDir = makeTempDir("random-continuity");
      initializeStore(saveDir, state);
      const loaded = loadPublishedCampaign(saveDir, { log: false }).state;
      log.push(`${step}: save+restore digest=${digestOf(state)}`);
      assert.equal(digestOf(loaded), digestOf(state), `恢复状态摘要不一致\n操作序列:\n${log.join("\n")}`);
      assert.equal(snapshot(loaded), snapshot(state));
      state = loaded;
      restored = true;
      checkInvariants(state, initial, log);
    }
  }
  assert.equal(restored, true);
  assert.ok(acceptedSplits > 0, `缺少成功拆分\n${log.join("\n")}`);
  assert.ok(acceptedReattaches > 0, `缺少成功归建\n${log.join("\n")}`);
  assert.ok(acceptedLosses > 0, `缺少成功损失\n${log.join("\n")}`);
  assert.ok(rejectedSplits > 0, `缺少聚合损失拆分拒绝\n${log.join("\n")}`);
  assert.ok(rejectedLosses > 0, `缺少错误损失请求\n${log.join("\n")}`);
  assert.ok(duplicateRejections > 0, `缺少重复损失拒绝\n${log.join("\n")}`);
});

test("I2 部署投影重算保留单位持久元数据（含作战半径与扩展字段）", () => {
  let state = smallCampaignState();
  const unit = state.units!["div-main"]!;
  unit.combatRadiusKm = 180;
  (unit as unknown as Record<string, unknown>).extensionTag = "keep-me";
  const symbol = structuredClone(unit.symbol);
  state = applyLoss(state, { id: "meta-loss", formationNodeId: "co1", personnel: 2 }).state;
  assert.equal(state.units?.["div-main"]?.combatRadiusKm, 180);
  assert.deepEqual(state.units?.["div-main"]?.symbol, symbol);
  assert.equal(
    (state.units?.["div-main"] as unknown as Record<string, unknown>).extensionTag,
    "keep-me",
  );
  state = deployFormationNode(state, { id: "det", nodeId: "bde2", location: { lon: 10, lat: 51 } });
  assert.equal(state.units?.["div-main"]?.combatRadiusKm, 180);
  state = reattachFormation(state, "det");
  assert.equal(state.units?.["div-main"]?.combatRadiusKm, 180);
  assert.equal(
    (state.units?.["div-main"] as unknown as Record<string, unknown>).extensionTag,
    "keep-me",
  );
});
