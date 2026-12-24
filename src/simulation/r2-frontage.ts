import type { Side } from "../model/types.js";
import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";
import type { R2ContactWindow } from "./r2-contacts.js";

export interface R2ExposurePool {
  id: string;
  deploymentId: string;
  side: Side;
  /** 由实际部署的工作账提供；这是可暴露份额，不是另一个存量账本。 */
  shares: number;
  reserve: number;
  priority: number;
  arrivedSecond: number;
  deployedSecond: number;
  releaseSecond: number;
}

export interface R2FrontageStep {
  atSecond: number;
  side: Side;
  frontage: number;
  admit: number;
}

export interface R2ExposureWindow extends R2ContactWindow {
  engagementId: string;
  poolId: string;
  deploymentId: string;
  side: Side;
  shares: number;
}

function fail(message: string): never {
  throw new ReadinessError("NEEDS_RULING", message);
}

const sides = ["red", "blue"] as const;
const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** 核对其他交战、支援或机动窗口的同一资源；相接时点可先释放再分配。 */
export function assertR2ExposureExclusive(windows: readonly R2ExposureWindow[]): void {
  const groups = new Map<string, R2ExposureWindow[]>();
  for (const window of windows) {
    assertReadinessSecond(window.fromSecond);
    assertReadinessSecond(window.toSecond);
    if (!window.poolId || !window.engagementId || !window.deploymentId || !isCount(window.shares) ||
        !window.shares || window.fromSecond >= window.toSecond) fail("暴露窗口或来源无效");
    const rows = groups.get(window.poolId) ?? [];
    rows.push(window);
    groups.set(window.poolId, rows);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.fromSecond - b.fromSecond);
    let end = -1;
    for (const current of group) {
      if (current.fromSecond < end) fail("同一来源在投入窗口被重复占用");
      end = current.toSecond;
    }
  }
}

export function allocateR2Frontage(input: {
  engagementId: string;
  window: R2ContactWindow;
  pools: readonly R2ExposurePool[];
  steps: readonly R2FrontageStep[];
  existing?: readonly R2ExposureWindow[];
}) {
  const { fromSecond, toSecond } = input.window;
  assertReadinessSecond(fromSecond);
  assertReadinessSecond(toSecond);
  if (!input.engagementId || fromSecond >= toSecond) fail("投入窗口无正时长或缺少来源");
  const byPool = new Map<string, R2ExposurePool>();
  const cuts = new Set([fromSecond, toSecond]);
  const includeCut = (second: number) => { if (second > fromSecond && second < toSecond) cuts.add(second); };
  for (const pool of input.pools) {
    for (const second of [pool.arrivedSecond, pool.deployedSecond, pool.releaseSecond]) assertReadinessSecond(second);
    if (!pool.id || !pool.deploymentId || byPool.has(pool.id) || !sides.includes(pool.side) ||
        !isCount(pool.shares) || !isCount(pool.reserve) || pool.reserve > pool.shares || !isCount(pool.priority) ||
        pool.arrivedSecond > pool.deployedSecond || pool.deployedSecond > pool.releaseSecond) fail("投入来源、预备份额或展开时点无效");
    byPool.set(pool.id, pool);
    includeCut(pool.arrivedSecond); includeCut(pool.deployedSecond); includeCut(pool.releaseSecond);
  }
  const steps = { red: new Map<number, R2FrontageStep>(), blue: new Map<number, R2FrontageStep>() };
  for (const step of input.steps) {
    assertReadinessSecond(step.atSecond);
    if (!sides.includes(step.side) || !isCount(step.frontage) || !isCount(step.admit) || step.admit > step.frontage ||
        step.atSecond < fromSecond || step.atSecond >= toSecond || steps[step.side].has(step.atSecond)) fail("正面或接续容量无效");
    steps[step.side].set(step.atSecond, step);
    includeCut(step.atSecond);
  }
  if (sides.some(side => !steps[side].has(fromSecond))) fail("双方均须给出同刻正面依据");
  const ordered = [...byPool.values()].sort((a, b) => a.priority - b.priority || compareText(a.id, b.id));
  const orderedCuts = [...cuts].sort((a, b) => a - b);
  const previous: Record<Side, Map<string, number>> = { red: new Map(), blue: new Map() };
  const limit = { red: 0, blue: 0 };
  const shareSeconds = { red: 0, blue: 0 };
  const exposure: R2ExposureWindow[] = [];
  const slices = orderedCuts.slice(0, -1).map((second, index) => {
    const endSecond = orderedCuts[index + 1]!;
    const totals = { red: 0, blue: 0 };
    for (const side of sides) {
      const step = steps[side].get(second);
      if (step) limit[side] = step.frontage;
      const ready = ordered.filter(pool => pool.side === side && pool.deployedSecond <= second && second < pool.releaseSecond);
      const retained = new Map<string, number>();
      let occupied = 0;
      for (const pool of ready) {
        const shares = Math.min(previous[side].get(pool.id) ?? 0, limit[side] - occupied);
        if (shares) { retained.set(pool.id, shares); occupied += shares; }
      }
      let admit = Math.min(step?.admit ?? 0, limit[side] - occupied);
      for (const pool of ready) {
        const shares = Math.min(admit, pool.shares - pool.reserve - (retained.get(pool.id) ?? 0));
        if (shares) { retained.set(pool.id, (retained.get(pool.id) ?? 0) + shares); admit -= shares; occupied += shares; }
      }
      for (const pool of ready) {
        const shares = retained.get(pool.id) ?? 0;
        if (shares) exposure.push({ poolId: pool.id, deploymentId: pool.deploymentId, engagementId: input.engagementId,
          side, fromSecond: second, toSecond: endSecond, shares });
      }
      totals[side] = occupied;
      shareSeconds[side] += occupied * (endSecond - second);
      previous[side] = retained;
    }
    return { fromSecond: second, toSecond: endSecond, totals };
  });
  assertR2ExposureExclusive([...(input.existing ?? []), ...exposure]);
  return { slices, exposure, averageShares: { red: shareSeconds.red / (toSecond - fromSecond), blue: shareSeconds.blue / (toSecond - fromSecond) },
    reserves: ordered.filter(pool => pool.reserve > 0).map(({ id, deploymentId, side, reserve }) => ({ poolId: id, deploymentId, side, shares: reserve })) };
}
