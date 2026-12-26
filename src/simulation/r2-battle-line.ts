import { ReadinessError } from "../readiness/model.js";
import type { R2IsolatedEncounter } from "./r2-isolated-round.js";

export type R2BattleMember = NonNullable<R2IsolatedEncounter["participants"]>[number];
function invalid(): never { throw new ReadinessError("NEEDS_RULING", "R2_FRONTAGE_ALLOCATION_INVALID"); }

export function battleMembers(event: R2IsolatedEncounter): R2BattleMember[] {
  const rows = (event.participants ?? (["a", "b"] as const).map(side => ({ ...event[side], ...event.contact,
    priority: 0, side, observedSecond: event.fire.knownSecond, basisRef: event.fire.basisRef }))).filter(row => row.fromSecond < row.toSecond);
  if (new Set(rows.map(row => row.deploymentId)).size !== rows.length || rows.some(row => row.side !== "a" && row.side !== "b" ||
      !Number.isSafeInteger(row.fromSecond) || !Number.isSafeInteger(row.toSecond) || row.fromSecond < event.contact.fromSecond ||
      row.toSecond > event.contact.toSecond || !Number.isFinite(row.priority) || row.observedSecond > row.fromSecond || !row.basisRef)) return invalid();
  for (const side of ["a", "b"] as const) if (!rows.some(row => row.side === side && row.deploymentId === event[side].deploymentId && row.actionId === event[side].actionId)) return invalid();
  return rows.sort((a, b) => a.fromSecond - b.fromSecond ||
    Number(b.deploymentId === event[b.side].deploymentId) - Number(a.deploymentId === event[a.side].deploymentId) || a.priority - b.priority || a.deploymentId.localeCompare(b.deploymentId));
}

/** 名额释放才允许排队部署上场；投入窗口内保持一个已付费实际编组。 */
export function allocateBattleLine<T>(rows: readonly R2BattleMember[], frontage: number | undefined,
  plan: (row: R2BattleMember, available?: number) => { shares: number; value: T } | undefined) {
  const booked: Array<{ row: R2BattleMember; shares: number; value: T }> = [];
  for (const row of rows) {
    const candidates = [...new Set([row.fromSecond, ...booked.map(old => old.row.toSecond)
      .filter(second => second > row.fromSecond && second < row.toSecond)])].sort((a, b) => a - b);
    for (const fromSecond of candidates) {
      let available: number | undefined;
      if (frontage !== undefined) {
        const points = [fromSecond, ...booked.map(old => old.row.fromSecond).filter(second => second > fromSecond && second < row.toSecond)];
        available = frontage - Math.max(...points.map(second => booked.filter(old => old.row.fromSecond <= second && second < old.row.toSecond)
          .reduce((sum, old) => sum + old.shares, 0)));
        if (available <= 0) continue;
      }
      const window = { ...row, fromSecond };
      const prepared = plan(window, available);
      if (!prepared?.shares) break;
      if (!Number.isSafeInteger(prepared.shares) || prepared.shares < 0 || (available !== undefined && prepared.shares > available)) return invalid();
      booked.push({ row: window, ...prepared });
      break;
    }
  }
  return booked;
}
