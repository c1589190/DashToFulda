import type { AnyTrialPhase, TimeWindow } from "./types.js";
export type TimePhase = AnyTrialPhase | "natural";
import { TrialError } from "./errors.js";

export interface ValidatedInterval {
  startSecond: number;
  endSecond: number;
  startHour: number;
  endHour: number;
}

export function toGameSeconds(
  hour: number,
  phase: TimePhase = "summary",
  label = "游戏时间",
): number {
  if (typeof hour !== "number" || !Number.isFinite(hour)) {
    throw new TrialError("INVALID_TIME_WINDOW", phase, `${label}必须为有限数值`);
  }
  const value = Math.round(hour * 3600);
  return Object.is(value, -0) ? 0 : value;
}

export function fromGameSeconds(seconds: number): number {
  return seconds / 3600;
}

export function intervalsOverlap(
  leftStart: number,
  leftEnd: number,
  rightStart: number,
  rightEnd: number,
): boolean {
  return leftStart < rightEnd && rightStart < leftEnd;
}

export function validateTimeInterval(
  startHour: unknown,
  endHour: unknown,
  window: TimeWindow,
  phase: TimePhase,
): ValidatedInterval {
  if (
    typeof startHour !== "number" ||
    typeof endHour !== "number" ||
    !Number.isFinite(startHour) ||
    !Number.isFinite(endHour)
  ) {
    throw new TrialError("INVALID_TIME_WINDOW", phase, "事件时间区间无效");
  }
  const windowStart = toGameSeconds(window.startHour, phase);
  const windowEnd = toGameSeconds(window.endHour, phase);
  const startSecond = toGameSeconds(startHour, phase);
  const endSecond = toGameSeconds(endHour, phase);
  if (startSecond >= endSecond) {
    throw new TrialError("INVALID_TIME_WINDOW", phase, "事件时段取整后为空或方向相反");
  }
  if (startSecond < windowStart || endSecond > windowEnd) {
    throw new TrialError("OUTSIDE_TIME_WINDOW", phase, "事件超出本轮四小时时间窗");
  }
  if (startSecond >= windowEnd) {
    throw new TrialError("OUTSIDE_TIME_WINDOW", phase, "T+4 不能开启本轮新事件");
  }
  return { startSecond, endSecond, startHour: startHour, endHour: endHour };
}

export function validatePointTime(
  hour: unknown,
  window: TimeWindow,
  phase: TimePhase,
  options: { allowWindowEnd?: boolean } = {},
): number {
  if (typeof hour !== "number" || !Number.isFinite(hour)) {
    throw new TrialError("INVALID_TIME_WINDOW", phase, "时刻无效");
  }
  const second = toGameSeconds(hour, phase);
  const windowStart = toGameSeconds(window.startHour, phase);
  const windowEnd = toGameSeconds(window.endHour, phase);
  if (second < windowStart || second > windowEnd || (!options.allowWindowEnd && second === windowEnd)) {
    throw new TrialError("OUTSIDE_TIME_WINDOW", phase, "时刻超出本轮有效时间窗");
  }
  return second;
}

/** 最接近整数；恰为半数时取偶数。 */
export function roundHalfEven(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("roundHalfEven 需要有限数值");
  }
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const floor = Math.floor(abs);
  const fraction = abs - floor;
  let result: number;
  if (Math.abs(fraction - 0.5) <= 1e-9) {
    result = floor % 2 === 0 ? floor : floor + 1;
  } else {
    result = Math.round(abs);
  }
  const signed = result * sign;
  return Object.is(signed, -0) ? 0 : signed;
}

export function diceModifierFromSum(sum: number): number {
  if (!Number.isInteger(sum) || sum < 2 || sum > 12) {
    throw new TrialError("INVALID_DICE", "summary", "2d6 点数和必须为 2 至 12 的整数");
  }
  if (sum <= 3) return -0.1;
  if (sum === 4) return -0.07;
  if (sum === 5) return -0.04;
  if (sum <= 8) return 0;
  if (sum === 9) return 0.04;
  if (sum === 10) return 0.07;
  return 0.1;
}

export function isDiceValue(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 6;
}
