import { currentReadinessOverride } from "./access.js";
import { effectiveDeploymentForNode, ensureDeploymentDocument } from "../deployment/deployments.js";
import type { DeploymentStateView } from "../deployment/types.js";
import { readinessSecond, ReadinessError, type CarryingCapacity, type OperationalReadiness } from "./model.js";
import { initializeReadiness, validateReadinessBalance, type ReadinessRules } from "./rules.js";
import { supplyAccounts } from "./supply.js";

export function initializeDeploymentReadiness<T extends DeploymentStateView>(state: T, rules: ReadinessRules): T {
  const atSecond = readinessSecond(state.hour ?? 0);
  const deployments = ensureDeploymentDocument(state);
  for (const entity of deployments.entities) {
    if (entity.readiness !== undefined) throw new ReadinessError("READINESS_CONFLICT", "不能覆盖已有部署战备库存");
    entity.readiness = initializeReadiness(rules, atSecond);
  }
  return { ...state, deployments };
}

export function deploymentReadinessForNode(state: DeploymentStateView, nodeId: string) {
  const found = effectiveDeploymentForNode(state.formations, ensureDeploymentDocument(state), nodeId);
  return found?.deployment.readiness ? { deploymentId: found.deployment.id, inherited: found.inherited, state: found.deployment.readiness } : undefined;
}

export function requireReadinessCheckpoint(state: OperationalReadiness, second: number): void {
  validateReadinessBalance(state);
  if (state.settledSecond !== second) throw new ReadinessError("READINESS_CONFLICT", "部署须结算到同一时点再改变状态");
}

function requireTransferCheckpoint(state: OperationalReadiness, second: number): void {
  requireReadinessCheckpoint(state, second);
  if (currentReadinessOverride(state)) {
    throw new ReadinessError("NEEDS_RULING", "分遣归建前须解除当前部署的人工特批，再分别裁定");
  }
}

/** 先分携行容量，再按同一比例划拨每类库存；不复制通路资质或效果。 */
export function splitDeploymentReadiness(source: OperationalReadiness, capacity: CarryingCapacity, atSecond: number) {
  requireTransferCheckpoint(source, atSecond);
  if (capacity.mode !== source.supply.mode) throw new ReadinessError("NEEDS_RULING", "分遣容量须与母部署库存口径一致");
  const parent = structuredClone(source);
  const child: OperationalReadiness = {
    schemaVersion: 1, rulesDigest: parent.rulesDigest, settledSecond: atSecond,
    organization: parent.organization, supply: structuredClone(source.supply),
  };
  const childAccounts = supplyAccounts(child);
  for (const [index, row] of supplyAccounts(parent).entries()) {
    const requested = capacity.mode === "simplified" ? capacity.reserve : capacity.materials[row.item as keyof typeof capacity.materials];
    const original = row.stock;
    if (!Number.isFinite(requested) || requested < 0 || requested > original.capacity) {
      throw new ReadinessError("NEEDS_RULING", "分遣携行容量无依据或超过母部署可划拨容量");
    }
    if (source.flowShares) {
      const share = source.flowShares[row.item] ?? 1;
      const allocated = original.capacity ? Math.min(share, share * requested / original.capacity) : 0;
      (child.flowShares ??= {})[row.item] = allocated;
      parent.flowShares![row.item] = share - allocated;
    }
    const retainedCapacity = original.capacity - requested;
    const proportional = original.capacity === 0 ? 0 : original.balance * (requested / original.capacity);
    // 满载时 balance - (capacity - requested) 可能比 requested 多一个舍入尾差。
    // 分别在本方容量内取值，避免拆分出超载库存；不放宽余额校验。
    const balance = Math.min(requested, original.balance, Math.max(original.balance - retainedCapacity, proportional));
    original.capacity = retainedCapacity;
    original.balance = Math.min(retainedCapacity, original.balance - balance);
    childAccounts[index]!.stock.capacity = requested;
    childAccounts[index]!.stock.balance = balance;
  }
  delete parent.route; // 分遣改变容量需求，不能将原通路吞吐许可赋给两支部队。
  validateReadinessBalance(parent);
  validateReadinessBalance(child);
  return { parent, child };
}

export function mergeDeploymentReadiness(parent: OperationalReadiness, child: OperationalReadiness, atSecond: number,
  personnel: { parent: number; child: number },
): OperationalReadiness {
  requireTransferCheckpoint(parent, atSecond);
  requireTransferCheckpoint(child, atSecond);
  if (parent.rulesDigest !== child.rulesDigest || parent.supply.mode !== child.supply.mode) {
    throw new ReadinessError("NEEDS_RULING", "归建库存或组织度使用不同规则口径");
  }
  const people = personnel.parent + personnel.child;
  if (![personnel.parent, personnel.child, people].every(value => Number.isSafeInteger(value) && value >= 0) || people === 0) {
    throw new ReadinessError("NEEDS_RULING", "归建须有明确且非零的人数作为组织度权重");
  }
  const result = structuredClone(parent);
  const incoming = supplyAccounts(child);
  for (const [index, row] of supplyAccounts(result).entries()) {
    if (parent.flowShares || child.flowShares) {
      const combined = (parent.flowShares?.[row.item] ?? 1) + (child.flowShares?.[row.item] ?? 1);
      if (combined > 1+1e-9) throw new ReadinessError('NEEDS_RULING','FLOW_SOURCE_CONFLICT');
      (result.flowShares ??= {})[row.item] = Math.min(1,combined);
    }
    row.stock.balance += incoming[index]!.stock.balance;
    row.stock.capacity += incoming[index]!.stock.capacity;
  }
  result.organization += (child.organization - parent.organization) * (personnel.child / people);
  for (const [id, digest] of Object.entries(child.effects ?? {})) {
    if (Object.hasOwn(result.effects ?? {}, id)) throw new ReadinessError("READINESS_CONFLICT", "归建双方的同刻效果编号重复，须核对账据");
    result.effects = { ...result.effects, [id]: digest };
  }
  if (Object.keys(result.effects ?? {}).length > 256) throw new ReadinessError("NEEDS_RULING", "归建同刻效果过多，须核对账据");
  delete result.route;
  validateReadinessBalance(result);
  return result;
}
