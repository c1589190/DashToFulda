import { adjudicationSource, combatRuleRefSchema, type CombatAdjudication, type CombatRuleVersion } from "../model/combat-rules.js";
import type { CampaignState } from "../model/campaign.js";
import { CombatResourceError, loadCombatManifest } from "../storage/combat-resources.js";
import { digestOf } from "../storage/digest.js";
import { campaignDynamicGround, r2CampaignRules, type R2CampaignRules } from "./r2-campaign-rules.js";
import { TrialError } from "./errors.js";
import type { RefereeInput, TrialResult } from "./types.js";

export function safeCombatLogBinding(state: CampaignState): { rulesVersion?: string; rulesDigest?: string } {
  const parsed = combatRuleRefSchema.safeParse(state.combatRules);
  return parsed.success ? { rulesVersion: parsed.data.version, rulesDigest: parsed.data.digest } : {};
}

interface ResolvedSelection {
  version: CombatRuleVersion;
  audit?: CombatAdjudication;
  r2?: R2CampaignRules;
}

export function selectCombatRules(state: CampaignState, referee: RefereeInput, saveDir?: string): ResolvedSelection {
  const declared = referee.rulesVersion;
  const nested: unknown = referee.r1?.rulesVersion;
  // 缺少顶层版本但存在旧式 r1 标记时，保留 R1 解析器的原错误与日志。
  const version = declared !== undefined ? declared : (nested === undefined ? "traditional" : "R1");
  if (version !== "traditional" && version !== "R1" && version !== "R2") {
    throw new TrialError("UNSUPPORTED_RULES_VERSION", "summary", "不支持指定的战斗规则版本");
  }
  const binding = state.combatRules;
  if (!binding) {
    if (version === "R2") throw new TrialError("RULES_REQUIRED", "summary", "R2 必须绑定独立合成局规则清单");
    return { version };
  }
  if (!saveDir) throw new TrialError("RULE_RESOURCE_MISSING", "summary", "试算缺少读取规则依赖的存档目录");
  let manifest;
  try {
    manifest = loadCombatManifest(saveDir, binding);
  } catch (error) {
    if (error instanceof CombatResourceError) throw new TrialError(error.code, "summary", error.message);
    throw error;
  }
  if (manifest.version !== version || (declared !== undefined && nested !== undefined && nested !== declared)) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "本轮请求与开局锁定的规则版本不一致");
  }
  if (version !== "traditional" || referee.rulesDigest !== undefined || referee.rules !== undefined) {
    const expected = digestOf(manifest.rules);
    if (referee.rulesDigest !== expected || digestOf(referee.rules ?? {}) !== expected) {
      throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "裁判参数与开局锁定的规则配置不一致");
    }
  }
  const source = adjudicationSource.safeParse(referee.adjudicationSource ?? (version === "traditional" ? "manual" : "rules"));
  if (!source.success) throw new TrialError("INVALID_REFEREE_INPUT", "summary", "裁判来源无效");
  let r2: R2CampaignRules | undefined;
  if (version === "R2") {
    const settings = r2CampaignRules.safeParse(manifest.rules.r2Campaign);
    if (manifest.synthetic !== referee.synthetic || !settings.success || !campaignDynamicGround.safeParse(manifest.rules.dynamicGround).success ||
        !manifest.rules.readiness || !manifest.rules.tactics || !["equipment", "personnel"].every(kind => manifest.components.some(ref => ref.kind === kind))) {
      throw new TrialError("RULES_NOT_READY", "summary", "锁定的 R2 六维规则包未就绪");
    }
    if (referee.r1 || referee.events?.length || referee.rulings?.length || referee.dice || referee.replayDice ||
        referee.ground.movements.length || referee.ground.engagements.length) {
      throw new TrialError("INVALID_REFEREE_INPUT", "summary", "R2 地面交战必须从冻结原令自动编排");
    }
    r2 = settings.data;
  }
  return { version, ...(r2 ? { r2 } : {}), audit: { version, manifestDigest: binding.digest, source: source.data, synthetic: manifest.synthetic || referee.synthetic === true } };
}

/** 写入端再验就绪和候选规则元数据，不依赖工作台或试算入口。 */
export function assertCombatPublishable(result: TrialResult): void {
  const binding = result.candidateState.combatRules;
  if ((binding?.version === "R2" || result.rulesVersion === "R2" || result.combatAdjudication?.version === "R2") &&
      (binding?.version !== "R2" || result.rulesVersion !== "R2" || typeof result.combatAdjudication?.synthetic !== 'boolean' ||
       result.r2?.schemaVersion !== 1 || !Array.isArray(result.r2.engagements) ||
       result.r2.engagements.some(row => row?.effects?.reviewable !== true))) {
    throw new TrialError("RULES_NOT_READY", "summary", "R2 候选没有来自合成战役的可审签执行记录");
  }
  if (result.rulesVersion !== undefined && result.rulesVersion !== "R1" && result.rulesVersion !== "R2" && result.rulesVersion !== "traditional") {
    throw new TrialError("UNSUPPORTED_RULES_VERSION", "summary", "不能签署未知规则的试算");
  }
  const audit = result.combatAdjudication;
  if (Boolean(binding) !== Boolean(audit) || (binding && (!combatRuleRefSchema.safeParse(binding).success ||
      audit?.manifestDigest !== binding.digest || audit.version !== binding.version ||
      (result.rulesVersion ?? "traditional") !== binding.version ||
      !adjudicationSource.safeParse(audit.source).success || typeof audit.synthetic !== "boolean"))) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "候选结果未绑定有效规则清单");
  }
}

export function verifyCombatCommit(saveDir: string, opening: CampaignState, referee: RefereeInput, result: TrialResult): void {
  assertCombatPublishable(result);
  const before = opening.combatRules;
  const after = result.candidateState.combatRules;
  if (digestOf(before ?? null) !== digestOf(after ?? null)) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "提交不能变更已锁定的开局规则");
  }
  const selected = selectCombatRules(opening, referee, saveDir);
  if ((result.rulesVersion ?? "traditional") !== selected.version ||
      digestOf(result.combatAdjudication ?? null) !== digestOf(selected.audit ?? null)) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "签署未绑定本轮裁判来源和规则摘要");
  }
  if ((selected.version === "R1" || selected.version === "R2") && result.rulesDigest !== referee.rulesDigest) {
    throw new TrialError("RULES_DIGEST_MISMATCH", "summary", "签署未绑定本轮规则摘要");
  }
}
