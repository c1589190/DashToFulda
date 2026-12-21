"""Generate per-unit review.md from extracted facts and formation tree."""

from __future__ import annotations

from collections import Counter
import json
from typing import Any

from .research_notes import CONFLICTS, WEB_REFERENCES
from .structure import equipment_kind, template_source
from .tree import aggregate_from_nodes

def map_morale(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    return {
        "极高": "very-high",
        "高": "high",
        "中": "medium",
        "低": "low",
        "待核": None,
        "待定": None,
    }.get(raw.strip())




def personnel_section(facts: dict[str, Any], root: Any) -> list[str]:
    lines = [
        "| 项目 | 旧账/母账 | 编制分配 | 说明 |",
        "|---|---:|---:|---|",
    ]
    p = facts["personnel"]
    if p.get("status") == "known":
        lines.append(f"| 人员 | {p['value']}（已知） | 见formation人员小计 | {p.get('source', {}).get('note', '')} |")
    else:
        lines.append(f"| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |")
    return lines




def build_review(facts: dict[str, Any], root: Any, alloc: dict[str, Any], meta: dict[str, dict[str, Any]]) -> str:
    uid = facts["motherId"]
    totals_by_id: dict[str, int] = {}
    original_by_id: dict[str, list[str]] = {}
    for entry in facts["totals"]["equipment"]:
        eq_id = entry["equipmentId"]
        totals_by_id[eq_id] = totals_by_id.get(eq_id, 0) + int(entry["quantity"]["value"])
        original_by_id.setdefault(eq_id, [])
        if entry["originalModel"] not in original_by_id[eq_id]:
            original_by_id[eq_id].append(entry["originalModel"])

    agg = aggregate_from_nodes(root)
    explicit_rem = alloc.get("explicitRemaining", {})
    lines: list[str] = [
        f"# {uid} · {facts['name']} — H+0 部队数据补齐复核",
        "",
        f"- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。",
        f"- 母 ID：`{uid}`；别名：{', '.join(f'`{a}`' for a in facts['aliases'])}",
        f"- 阵营/国家/体制：`{facts['side']}` / {facts['country']} / `{facts['system']}`",
        f"- 层级/兵种/类型：`{facts['echelon']}`（旧码 `{facts.get('legacyEchelon')}`） / `{facts['branch']}` / {facts['type']}",
        f"- H+0 受令席：`{facts['assignedSeat']}`；旧 `homeRegion={facts['homeRegion']}`；上级：{facts.get('parentCommand') or '—'} {facts.get('commandName') or ''}".rstrip(),
        f"- 原始来源：{facts['source']['locator']}",
        "",
        "## 原始出处与资料",
        "",
    ]
    docs = facts["source"].get("documents") or []
    if docs:
        for doc in docs:
            lines.append(f"- {doc.get('title', '文档')}：`{doc.get('path', '')}`")
    else:
        lines.append("- 旧版H+0统一账 `game_units/_war_state.js`（单位字段、装备组、subunits）；未发现单独单位文档条目。")
    refs = facts["source"].get("references") or []
    for ref in refs[:24]:
        title = ref.get("title") or "参考"
        url = ref.get("url") or ""
        lines.append(f"- {title}" + (f"：<{url}>" if url else ""))
    lines.append("")
    lines.append("## 人员与逐型号对账")
    lines.append("")
    lines.append("\n".join(personnel_section(facts, root)))
    lines.append("")
    lines.append("| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |")
    lines.append("|---|---|---:|---:|---:|---:|---:|---|")
    all_ids = sorted(set(totals_by_id) | set(agg["equipment"]))
    for eq_id in all_ids:
        total = totals_by_id.get(eq_id, 0)
        bucket = agg["equipment"].get(eq_id, {"known": 0, "estimated": 0, "total": 0})
        known = int(bucket.get("known", 0))
        estimated = int(bucket.get("estimated", 0))
        balance = total - known - estimated
        explicit_before = int(explicit_rem.get(eq_id, 0))
        originals = ", ".join(original_by_id.get(eq_id, [eq_id]))
        note_bits = []
        if explicit_before > 0:
            note_bits.append(f"旧账未细分{explicit_before}已按模板估算分配")
        if bucket.get("unknown"):
            note_bits.append(f"unknown×{len(bucket['unknown'])}")
        if bucket.get("ambiguous"):
            note_bits.append(f"ambiguous×{len(bucket['ambiguous'])}")
        lines.append(
            f"| {originals} | `{eq_id}` | {total} | {known} | {estimated} | {balance} | {explicit_before} | {'；'.join(note_bits) or '与母账一致'} |"
        )
    if not all_ids:
        lines.append("| — | — | 0 | 0 | 0 | 0 | 0 | 旧账无型号库存 |")
    if facts["totals"].get("textGroups"):
        lines.append("")
        lines.append("### 纯文字装备组（保留原文，不进入数值库存）")
        lines.append("")
        for g in facts["totals"]["textGroups"]:
            lines.append(f"- {g['group']}：{g['text']}")
    if facts.get("plannedTotals"):
        lines.append("")
        lines.append("### 旧账计划/满编额（与 H+0 库存分列）")
        lines.append("")
        for item in facts["plannedTotals"]["equipment"]:
            lines.append(f"- {item['originalModel']}（`{item['equipmentId']}`）：{item['quantity']['value']} {item['unit']}")
    # Personnel reconciliation note
    lines.append("")
    lines.append("## 分配方法、模板与来源")
    lines.append("")
    lines.append(f"- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。")
    lines.append(f"- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。")
    normalized = alloc.get("roleNormalization") or {}
    if normalized.get("method") == "role-coherent-v1":
        lines.append("- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。")
        lines.append("- 装备归位范围：" + "、".join(f"`{k}`" for k in normalized.get("managedKinds", [])) + "。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。")
    templates = Counter(n.metadata.get("expandedByTemplate") for n in root.iter_nodes() if n.metadata.get("expandedByTemplate"))
    if templates:
        lines.append("- 使用模板：" + "、".join(f"`{k}`×{v}" for k, v in sorted(templates.items())))
    else:
        lines.append("- 使用模板：未再向下拆分（资料仅到整牌/现有分项，或为非战斗支援/航空编组）。")
    src = template_source(facts)
    lines.append(f"- 模板依据：{src.get('title', '')}" + (f"（{src.get('url')}）" if src.get("url") else ""))
    lines.append(f"- 模板说明：{src.get('note', '')}")
    if facts.get("legacySubunitEquip"):
        agg_notes = [e.get("note") for e in facts["legacySubunitEquip"] if e.get("aggregate") and e.get("note")]
        for note in agg_notes[:3]:
            lines.append(f"- 旧账整牌推算口径：{note}")
    if facts.get("legacyState", {}).get("inventoryNote"):
        lines.append(f"- 旧牌装备口径：{facts['legacyState']['inventoryNote']}")
    lines.append("")
    lines.append("## 冲突与口径记录")
    lines.append("")
    conflicts = CONFLICTS.get(uid, [])
    if conflicts:
        for item in conflicts:
            lines.append(f"- {item}")
    else:
        lines.append("- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。")
    for note in root.metadata.get("legacyNotes") or []:
        lines.append(f"- 旧账说明：{note}")
    if facts.get("legacyState", {}).get("inventoryNote") and "推算" in str(facts["legacyState"]["inventoryNote"]):
        lines.append("- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。")
    lines.append("")
    lines.append("## 部署与入场条件")
    lines.append("")
    pos = facts["position"]
    if pos.get("status") == "on_map":
        lines.append(f"- H+0 在图：棋盘像素 `({pos.get('x')}, {pos.get('y')})` → 经纬度 `({pos.get('lon')}, {pos.get('lat')})`；旧地名：{pos.get('loc')}。")
        lines.append(f"- 转换方法：{pos.get('conversion', {}).get('method')}；地名/地形复核：{pos.get('conversion', {}).get('placeNameCrossCheck')}。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。")
        lines.append(f"- 部署实体：`{uid}-main` 锚定根节点 `{uid}`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。")
    else:
        lines.append("- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。")
        om = facts.get("offMap") or {}
        if om.get("entryLocation"):
            e = om["entryLocation"]
            lines.append(f"- 预定时点/入场点：H+{e.get('hour')}，像素 `({e.get('x')}, {e.get('y')})` → `({e.get('lon')}, {e.get('lat')})`，{e.get('loc')}。")
        if om.get("arrivalBase"):
            lines.append(f"- 旧版到达进度：{json.dumps(om.get('arrivalBase'), ensure_ascii=False)}；到达时刻：{json.dumps(om.get('arrival'), ensure_ascii=False)}。")
        if om.get("timedEntry"):
            lines.append(f"- 旧版 timedEntry：{json.dumps(om.get('timedEntry'), ensure_ascii=False)}。")
        if om.get("status"):
            lines.append(f"- 离图状态：{om.get('status')}。")
        lines.append("- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。")
    lines.append("")
    lines.append("## 战备、动员、补给与 R1 初值")
    lines.append("")
    st = facts.get("legacyState") or {}
    morale_raw = st.get("morale")
    morale_r1 = map_morale(morale_raw)
    lines.append("| R1/开局项 | 旧账值 | 说明 |")
    lines.append("|---|---|---|")
    lines.append(f"| `baselinePersonnel` | {facts['personnel'].get('value') if facts['personnel'].get('status') == 'known' else '未知'} | 旧账人员总数；逐节点分配为估算。 |")
    lines.append(f"| `baselineEquipment` | {len(totals_by_id)} 个型号 / {sum(totals_by_id.values())} 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |")
    lines.append(f"| `initialCombatPower`/旧 `str` | {st.get('str')} | 旧牌整备/战力百分比；非实有率。 |")
    lines.append(f"| `morale` | 旧：{morale_raw}；R1映射：{morale_r1 or '待裁'} | 旧牌为主观档位，映射待GM确认。 |")
    lines.append(f"| 补给/后勤 | 旧 `log`：{st.get('log')}；`task`：{st.get('task')} | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |")
    lines.append(f"| 动员/战备 | `{json.dumps(st.get('mobilize') or st.get('readiness') or st.get('readinessBasis') or '无', ensure_ascii=False)}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |")
    if facts.get("offMap"):
        om = facts["offMap"]
        if om.get("arrivalBase"):
            lines.append(f"| 到达时刻 | `{json.dumps(om.get('arrival'), ensure_ascii=False)}` | 旧版境外增援/返德进度。 |")
    lines.append(f"| 接触/损失 | `contact={st.get('contact')}`；`lossLast={st.get('lossLast')}`；`lossTotal={st.get('lossTotal')}`；`lastDeductTurn={st.get('lastDeductTurn')}` | H+0 旧账记录；H+4后损失/调动未回填。 |")
    lines.append("| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |")
    lines.append("")
    lines.append("## 待裁项与完成度")
    lines.append("")
    lines.append("- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。")
    if facts["personnel"].get("status") != "known":
        lines.append("- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。")
    else:
        lines.append("- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。")
    if facts.get("plannedTotals"):
        lines.append("- H+0库存为零/未取装，旧版 plan 仅在 `legacy-extract.plannedTotals` 与本节分列，不填入实编实际合计。")
    for gap in facts.get("gaps") or []:
        lines.append(f"- {gap}")
    lines.append("- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。")
    lines.append("")
    lines.append("## 联网与文献核对参考（按体系）")
    lines.append("")
    scope = {
        "soviet-army": "soviet", "soviet-air-force": "soviet",
        "east-german-army": "nva", "east-german-air-force": "nva", "east-german-border-guards": "nva",
        "us-army": "us", "us-air-force": "us",
        "west-german-army": "frg", "west-german-air-force": "frg", "west-german-navy": "frg",
        "british-army": "british", "royal-air-force": "british",
        "belgian-army": "belgian", "belgian-air-force": "belgian",
        "royal-netherlands-army": "dutch", "royal-netherlands-air-force": "dutch",
        "danish-army": "belgian", "royal-danish-air-force": "belgian",
    }.get(facts["system"])
    for ref in WEB_REFERENCES:
        if scope is None or ref["scope"] == scope:
            lines.append(f"- {ref['title']}：<{ref['url']}> — {ref['use']}")
    if scope is None:
        lines.append("- 多国/合成编组按各组成国模板参考；详见旧账史料核对与本目录已列来源。")
    lines.append("")
    return "\n".join(lines)
