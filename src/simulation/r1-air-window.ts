import { TrialError } from './errors.js';
import { intervalsOverlap, toGameSeconds, validateTimeInterval } from './r1-time.js';
import type { AirShare, TimeWindow } from './types.js';

type AllocationWindow = Pick<AirShare, 'windowStartHour' | 'windowEndHour'>;

/** 份额未指定边界时沿用本轮正式行动可用时段。 */
export function allocationWindow(
  share: AllocationWindow,
  round: TimeWindow,
  decisionHour = round.startHour,
): TimeWindow {
  const startHour = share.windowStartHour ?? Math.max(round.startHour, decisionHour);
  const endHour = share.windowEndHour ?? round.endHour;
  const interval = validateTimeInterval(startHour, endHour, round, '3A');
  if (interval.startSecond < toGameSeconds(decisionHour, '3A')) {
    throw new TrialError('OUTSIDE_TIME_WINDOW', '3A', '航空任务早于正式决策生效时间');
  }
  return { startHour, endHour };
}

/** 支援可以只覆盖交战的一部分，但必须在事件内有实际可用时间。 */
export function assertShareOverlap(share: AirShare, event: TimeWindow, phase: '3B' | '3C'): void {
  const start = toGameSeconds(event.startHour, phase);
  const end = toGameSeconds(event.endHour, phase);
  const from = toGameSeconds(share.windowStartHour ?? event.startHour, phase);
  const until = toGameSeconds(share.windowEndHour ?? event.endHour, phase);
  if (from >= until || !intervalsOverlap(from, until, start, end)) {
    throw new TrialError('OUTSIDE_TIME_WINDOW', phase, '航空份额与任务时段不相交', { shareId: share.shareId });
  }
}
