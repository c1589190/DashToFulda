import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";
import { r2PointAt, validateR2Trajectories, type R2ContactWindow, type R2Trajectory, type R2TrajectorySegment } from "./r2-contacts.js";

function clip(segment: R2TrajectorySegment, fromSecond: number, toSecond: number): R2TrajectorySegment | undefined {
  const from = Math.max(segment.fromSecond, fromSecond), to = Math.min(segment.toSecond, toSecond);
  if (from >= to) return undefined;
  return { ...segment, fromSecond: from, toSecond: to,
    from: from === segment.fromSecond ? { ...segment.from } : r2PointAt(segment, from),
    to: to === segment.toSecond ? { ...segment.to } : r2PointAt(segment, to) };
}

export type R2MovementAftermath = "resume" | "invalidate" | { retreat: readonly R2TrajectorySegment[] };

/** 保留已经执行的机动；事件不增加本轮时间，超出轮末的原计划作为待验证余程。 */
export function interruptR2Movement(trajectory: R2Trajectory, round: R2ContactWindow,
  interruption: R2ContactWindow & { aftermath: R2MovementAftermath }) {
  validateR2Trajectories([trajectory]);
  const aftermath = interruption.aftermath;
  const retreat = typeof aftermath === "object" && aftermath !== null ? aftermath.retreat : undefined;
  for (const second of [round.fromSecond, round.toSecond, interruption.fromSecond, interruption.toSecond]) assertReadinessSecond(second);
  if (interruption.fromSecond >= interruption.toSecond || interruption.fromSecond < round.fromSecond || interruption.toSecond > round.toSecond ||
      (aftermath !== "resume" && aftermath !== "invalidate" && (!Array.isArray(retreat) || !retreat.length))) {
    throw new ReadinessError("NEEDS_RULING", "机动中断必须占用本轮内的正时长");
  }
  const active = trajectory.segments.find(segment => segment.fromSecond <= interruption.fromSecond && interruption.fromSecond < segment.toSecond);
  if (!active) throw new ReadinessError("NEEDS_RULING", "没有可核对的中断时点位置");
  const at = interruption.fromSecond === active.fromSecond ? { ...active.from } : r2PointAt(active, interruption.fromSecond);
  const spent = interruption.toSecond - interruption.fromSecond;
  const before = trajectory.segments.flatMap(segment => clip(segment, round.fromSecond, interruption.fromSecond) ?? []);
  const hold = (fromSecond: number, toSecond: number, point: typeof at, corridor?: string): R2TrajectorySegment[] =>
    fromSecond < toSecond ? [{ fromSecond, toSecond, from: { ...point }, to: { ...point }, ...(corridor ? { corridor } : {}) }] : [];
  let stopped = hold(interruption.fromSecond, aftermath === "resume" ? interruption.toSecond : round.toSecond, at, active.corridor);
  if (retreat) {
    const first = retreat[0]!, last = retreat.at(-1)!;
    if (first.fromSecond < interruption.fromSecond || first.from.lon !== at.lon || first.from.lat !== at.lat ||
        last.toSecond > interruption.toSecond || retreat.some((row, index) => index > 0 && row.fromSecond !== retreat[index - 1]!.toSecond)) {
      throw new ReadinessError("NEEDS_RULING", "退却必须从实际中断点起步，且不能借用交战窗之外的时间");
    }
    stopped = [...hold(interruption.fromSecond, first.fromSecond, at, active.corridor), ...structuredClone(retreat),
      ...hold(last.toSecond, round.toSecond, last.to, last.corridor)];
  }
  const after = aftermath !== "resume" ? [] : trajectory.segments.flatMap(segment => {
    const remaining = clip(segment, interruption.fromSecond, Number.MAX_SAFE_INTEGER);
    if (!remaining) return [];
    const next = { ...remaining, fromSecond: remaining.fromSecond + spent, toSecond: remaining.toSecond + spent };
    assertReadinessSecond(next.fromSecond);
    assertReadinessSecond(next.toSecond);
    return [next];
  });
  const withinRound = after.flatMap(segment => clip(segment, interruption.toSecond, round.toSecond) ?? []);
  const pending = after.flatMap(segment => clip(segment, round.toSecond, Number.MAX_SAFE_INTEGER) ?? []);
  const revised = { ...trajectory, segments: [...before, ...stopped, ...withinRound] };
  validateR2Trajectories([revised]);
  return { trajectory: revised, at, spent, pending, requiresRecheck: aftermath !== "resume" || pending.length > 0 };
}
