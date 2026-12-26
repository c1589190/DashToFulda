import { z } from "zod";
import type { FrozenSeatDecision } from "../orders/types.js";
import { ReadinessError } from "../readiness/model.js";

export const r2EngagementAuthorization = z.enum(["avoid", "self-defense", "screen", "active"]);
export type R2EngagementAuthorization = z.infer<typeof r2EngagementAuthorization>;

export const movementOptions = z.object({
  engagementAuthorization: r2EngagementAuthorization.default("self-defense"),
  routeLaneIds: z.array(z.string().min(1)).min(1).max(50).optional(),
  // 独立于本轮行动目标，供战后被迫撤退时使用。
  withdrawalDestination: z.strictObject({lon:z.number().min(-180).max(180),lat:z.number().min(-90).max(90)}).optional(),
  // 旧原令未声明射击时不添加字段；只有显式 true 才是牵制请求。
  contactFire: z.boolean().optional(),
});

/** 只读冻结事项；战术卡不能更改授权或指定路线。 */
export function readR2MovementOptions(decision: FrozenSeatDecision, actionId: string, unitId: string) {
  const actions = decision.actions?.filter(action => action.actionId === actionId) ?? [];
  const action = actions[0];
  if (decision.kind !== "command" || actions.length !== 1 || !action || !decision.units.includes(unitId) ||
      (action.targetUnit !== undefined && action.targetUnit !== unitId) ||
      (action.targetUnitIds !== undefined && !action.targetUnitIds.includes(unitId))) {
    throw new ReadinessError("NEEDS_RULING", "机动缺少本部署的冻结事项授权");
  }
  const parsed = movementOptions.safeParse(action.parameters ?? {});
  if (!parsed.success) throw new ReadinessError("NEEDS_RULING", "冻结机动的路线或交战授权无效");
  return parsed.data;
}
