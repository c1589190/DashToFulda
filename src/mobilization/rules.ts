export interface MobilizationRuleTable {
  confirmed: Record<string, string>;
  pending: Record<string, string>;
}

export const MOBILIZATION_RULES: MobilizationRuleTable = {
  confirmed: {
    "direct-frontline-stop":
      "直接参加一线作战的建制在其首次直接参战时刻永久中止尚未完成的动员；单凭移动、射击或受袭不得判停。",
    "rear-support-continues":
      "后方火力支援、单纯转移和后方整编不自动中止动员。",
    "organic-assault-stop":
      "后方单位遭成建制突袭并直接参战时，按实际参战范围永久中止动员，交战损失另扣。",
    "harassment-interference":
      "零星渗透、炮击、空袭和导弹袭击只造成当轮动员降速，不永久中止；无后续干扰即恢复正常速度。",
    "recommended-reductions":
      "裁判推荐三档降幅：一般 33%、中等 66%、严重 100%；引擎按整数秒和定点比例核算。",
    "scope-by-formation":
      "整旅参战覆盖其实际参战子树，抽调营只处理对应范围；范围重叠先去重，配属、拆分、归建沿用原库存节点身份。",
    "truncate-at-combat":
      "按首次直接参战时刻截断；在此之前结清截至该时刻的增量，之后的袭击不影响此前进度。",
    "separate-losses":
      "动员增量只补计划缺口，不恢复战损；初始缺编不计入战损或士气损失率。",
    "single-issue-ledger":
      "累计应新增量 floor(缺口×min(累计有效时间,正常耗时)/正常耗时) 减去此前累计已发；重算、重复确认和读档不得重复入账。",
  },
  pending: {
    eligibility:
      "哪些建制纳入动员计划由剧本与阵营计划确定；90% 只作调查线索，缺编本身不触发动员。规则表同时记录“缺编未列入”与“高充实率未完成”两类案例。",
    "multi-interference":
      "同一节点同轮多次袭扰由裁判综合给一次降幅；引擎对重复裁定取最高降幅而不重复相乘。",
    "delay":
      "受干扰时段不产生有效工时，完成时刻按剩余有效工时顺延，不自动追赶原定时刻。",
    "same-instant-priority":
      "动员完成与直接参战发生在同一时刻时，优先保留已完成状态，不再记中止。",
    "same-time-order":
      "同刻的动员结算先于该刻损失与参战中止判定，之后再应用战损。",
  },
};

export interface EligibilityCandidate {
  includedInPlan: boolean;
  completed?: boolean;
  /** 仅作调查线索的整备率，0..1。 */
  fullness?: number;
  understrength?: boolean;
}

export interface EligibilityResult {
  eligible: boolean;
  reason: "not-in-plan" | "already-completed" | "included-unfinished";
}

/** 剧本选取条件：只看是否纳入计划且尚未完成；缺编或高充实率本身都不是开关。 */
export function evaluateMobilizationEligibility(
  candidate: EligibilityCandidate,
): EligibilityResult {
  if (!candidate.includedInPlan) {
    return { eligible: false, reason: "not-in-plan" };
  }
  if (candidate.completed === true) {
    return { eligible: false, reason: "already-completed" };
  }
  return { eligible: true, reason: "included-unfinished" };
}
