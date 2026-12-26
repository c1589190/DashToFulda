export const MATERIALS = ["fuel", "ammunition", "general"] as const;
export type Material = typeof MATERIALS[number];
export type Stock = { balance: number; capacity: number };
export type SupplyStock = { mode: "simplified"; reserve: Stock }
  | { mode: "detailed"; materials: Record<Material, Stock> };
export type CarryingCapacity = { mode: "simplified"; reserve: number }
  | { mode: "detailed"; materials: Record<Material, number> };
export type SupplyAvailability = "normal" | "limited" | "cutoff";
export type SupplyStatus = SupplyAvailability | "isolated";
export type WithdrawalStatus = "open" | "blocked" | "unknown";
export const ISOLATION_EXCEPTIONS = ["withdraw", "reinforce", "replenish", "recover"] as const;
export type IsolationException = typeof ISOLATION_EXCEPTIONS[number];
export type ReadinessAction = "attack" | "move" | "defend" | "hold" | "rest" | "withdraw" | "disengage" | "rout"
  | "breakout" | "reinforce" | "replenish";

export interface RouteAccess {
  supply: SupplyAvailability;
  withdrawal: WithdrawalStatus;
  /** 通路本时点可带入的标准量/小时；详细物资在此基础上分别折算。 */
  throughput: number;
  evaluatedSecond: number;
  source: { kind: "graph"; revision: string };
}

export interface ReadinessOverrideInput {
  status?: SupplyStatus;
  allow: IsolationException[];
  untilSecond: number;
}
export interface ReadinessOverride extends ReadinessOverrideInput {
  sinceSecond: number;
  basis: string;
}

export interface OperationalReadiness {
  schemaVersion: 1;
  rulesDigest: string;
  settledSecond: number;
  organization: number;
  supply: SupplyStock;
  /** 分面试推：各物资每小时需求及补入占拆前来源的比例。 */
  flowShares?: Partial<Record<Material | 'reserve', number>>;
  route?: RouteAccess;
  override?: ReadinessOverride;
  lastOverrideChange?: { atSecond: number; basis: string; action: "set" | "released" };
  lastOrganizationChange?: { atSecond: number; before: number; after: number; basis: string };
  lastStep?: { id: string; digest: string; fromSecond: number; toSecond: number; status: "completed" | "blocked" };
  /** 只保留当前结算秒的幂等键；旧秒不得再次补登效果。 */
  effects?: Record<string, string>;
}

export const INTENSITIES = ["low", "normal", "high", "extreme"] as const;
export type ReadinessIntensity = typeof INTENSITIES[number];
export type ReadinessActivity = "hold" | "rest" | "move" | "forced-march" | "engage";

export class ReadinessError extends Error {
  constructor(readonly code: "NEEDS_RULING" | "READINESS_CONFLICT" | "INVALID_READINESS" | "SUPPLY_SHORTAGE", message: string) {
    super(message);
  }
}

export function readinessSecond(hour: number): number {
  const value = hour * 3600;
  const second = Math.round(value);
  if (!Number.isSafeInteger(second) || second < 0 || Math.abs(second - value) > 1e-6) {
    throw new ReadinessError("INVALID_READINESS", "战备时刻须可按游戏秒表示");
  }
  return second;
}

export function assertReadinessSecond(second: number): void {
  if (!Number.isSafeInteger(second) || second < 0) throw new ReadinessError("INVALID_READINESS", "游戏秒无效");
}
