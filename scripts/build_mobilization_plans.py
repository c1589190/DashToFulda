"""Generate versioned mobilization plans and the research checklist from legacy assets."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "assets/legacy/manifest.json"
OUT_PLAN = ROOT / "assets/scenario/mobilization.json"
OUT_DOC = ROOT / "docs/mobilization-research.md"
PLAN_VERSION = "mobilization-0.1.0"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def equipment_totals(extract: dict) -> dict[str, int]:
    totals: dict[str, int] = {}
    for item in extract.get("totals", {}).get("equipment", []):
        qty = item.get("quantity", {})
        if qty.get("status") in ("known", "estimated"):
            value = int(qty.get("value", 0))
            totals[item["equipmentId"]] = totals.get(item["equipmentId"], 0) + value
    return dict(sorted(totals.items()))


def planned_equipment(extract: dict) -> dict[str, int] | None:
    planned = extract.get("plannedTotals")
    if not planned or not planned.get("equipment"):
        return None
    totals: dict[str, int] = {}
    for item in planned["equipment"]:
        qty = item.get("quantity", {})
        if qty.get("status") in ("known", "estimated"):
            totals[item["equipmentId"]] = int(qty.get("value", 0))
    return dict(sorted(totals.items())) or None


def arrived_personnel(extract: dict) -> int | None:
    personnel = extract.get("personnel", {})
    if personnel.get("status") in ("known", "estimated"):
        return int(personnel.get("value", 0))
    return None


def build_plans(manifest: dict) -> tuple[dict, list[dict]]:
    plans: list[dict] = []
    diff_rows: list[dict] = []
    for summary in sorted(manifest["units"], key=lambda item: item["motherId"]):
        mother_id = summary["motherId"]
        unit_dir = ROOT / "assets/legacy" / summary["path"]
        extract = read_json(unit_dir / "legacy-extract.json")
        legacy = extract.get("legacyState") or {}
        mobilize = legacy.get("mobilize")
        readiness = legacy.get("readiness")
        initial = None
        full = None
        ordered = None
        if isinstance(mobilize, dict):
            initial = mobilize.get("initial")
            full = mobilize.get("full")
            ordered = mobilize.get("orderedHour")
        full_hours = None
        if isinstance(full, (int, float)) and full > 0:
            full_hours = float(full)
        elif isinstance(readiness, dict) and readiness.get("mobilizationHours"):
            full_hours = float(readiness["mobilizationHours"])
        ratio = None
        if isinstance(initial, (int, float)) and initial > 0:
            ratio = round(float(initial) / 100.0, 4)
        arrived_equipment = equipment_totals(extract)
        planned = planned_equipment(extract)
        person = arrived_personnel(extract)
        candidate = (
            isinstance(initial, (int, float))
            and initial > 0
            and initial < 90
            and full_hours is not None
        )
        approval = "not-required"
        pending_reason = None
        notes: list[str] = []
        if candidate:
            if mother_id == "NATO-5PD":
                approval = "approved"
                notes.append("剧本示例核定：H+0 下令，旧账 60% 到位量与旧版 plan 目标均按剧本参数；历史实有与征召时限仍待 GM 复核。")
            elif planned is None:
                approval = "pending"
                pending_reason = "缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推）"
            else:
                approval = "pending"
                pending_reason = "史料复核批次未完成；保留差异表数值但不作为正式启用参数"
        elif isinstance(initial, (int, float)) and initial < 90:
            approval = "excluded"
            pending_reason = "旧账有动员标记但缺少可核算的剩余正常工时或完成状态"
        else:
            approval = "not-required" if mobilize is not None or legacy.get("str") is not None else "unknown"
            if legacy.get("str") is not None and initial is None:
                pending_reason = "未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员"
        plan: dict = {
            "planId": mother_id,
            "planVersion": PLAN_VERSION,
            "motherId": mother_id,
            "nodeId": mother_id,
            "side": extract["side"],
            "country": extract.get("country") or "UNKNOWN",
            "approval": approval,
            "configStatus": "pending",
            "source": {
                "kind": "legacy",
                "title": "《富尔达 1980》0.7.0 H+0 统一账",
                "locator": f"assets/legacy/{summary['path']}/legacy-extract.json",
                "date": manifest.get("generatedAt", "2026-12-17"),
                "credibility": "scenario-estimate",
            },
        }
        if pending_reason:
            plan["pendingReason"] = pending_reason
        if notes:
            plan["notes"] = notes
        target_personnel = None
        if planned and person is not None and ratio:
            target_personnel = round(person / ratio)
        target_equipment = planned
        if mother_id == "NATO-5PD":
            plan["approval"] = "approved"
            plan["orderedHour"] = 0
            plan["normalHours"] = full_hours
            plan["arrived"] = {
                "personnel": person,
                "equipment": arrived_equipment,
            }
            plan["target"] = {
                "personnel": target_personnel,
                "equipment": target_equipment,
            }
            plan["initialRatio"] = ratio
            plan["targetBasis"] = "装备取旧版 plan 满编额；人员由旧账 21300 与 60% 到位率按同一比例推算一次（估值）。"
            plan["basis"] = "旧账 mobilize.initial=60、full=120，旧版 plan 装备目标。"
        elif approval == "pending" and planned and person is not None and ratio:
            plan["arrived"] = {"personnel": person, "equipment": arrived_equipment}
            plan["target"] = {
                "personnel": target_personnel,
                "equipment": target_equipment,
            }
            plan["normalHours"] = full_hours
            plan["initialRatio"] = ratio
            plan["targetBasis"] = "调查差异值：装备取旧版 plan；人员按旧账到位比例推算一次（估值，未启用）。"
        elif approval == "pending":
            plan["normalHours"] = full_hours
            if ratio is not None:
                plan["initialRatio"] = ratio
            plan["pendingReason"] = pending_reason
        plans.append(plan)
        diff_rows.append(
            {
                "motherId": mother_id,
                "side": extract["side"],
                "country": extract.get("country") or "UNKNOWN",
                "name": extract.get("name"),
                "legacyInitial": initial,
                "legacyFullHours": full_hours,
                "arrivedPersonnel": person,
                "arrivedEquipment": sum(arrived_equipment.values()),
                "plannedTargetAvailable": planned is not None,
                "approval": approval,
                "pendingReason": pending_reason,
                "nodeRef": mother_id,
                "formationNodes": summary.get("formationNodes"),
            }
        )
    file = {
        "schemaVersion": 1,
        "planVersion": PLAN_VERSION,
        "generatedAt": manifest.get("generatedAt", "2026-12-17"),
        "notice": "版本化开局动员计划。仅 approved 计划参与正式推演；pending 为调查差异值，不启用。",
        "counts": {
            "total": len(plans),
            "red": sum(1 for p in plans if p["side"] == "red"),
            "blue": sum(1 for p in plans if p["side"] == "blue"),
            "approved": sum(1 for p in plans if p["approval"] == "approved"),
            "pending": sum(1 for p in plans if p["approval"] == "pending"),
            "notRequired": sum(1 for p in plans if p["approval"] == "not-required"),
            "excluded": sum(1 for p in plans if p["approval"] == "excluded"),
            "unknown": sum(1 for p in plans if p["approval"] == "unknown"),
        },
        "pending": [
            {
                "motherId": p["motherId"],
                "approval": p["approval"],
                "reason": p.get("pendingReason"),
            }
            for p in plans
            if p["approval"] in ("pending", "unknown", "excluded")
        ],
        "plans": plans,
    }
    return file, diff_rows


def write_doc(manifest: dict, diff_rows: list[dict], plan_file: dict) -> None:
    counts = plan_file["counts"]
    unknown_personnel = [
        row["motherId"] for row in diff_rows
        if row["arrivedPersonnel"] is None
    ]
    missing_targets = [
        row["motherId"] for row in diff_rows
        if row["legacyInitial"] is not None
        and row["legacyInitial"] < 90
        and not row["plannedTargetAvailable"]
    ]
    lines: list[str] = []
    lines.append("# 双方动员资料核查表（版本化计划 " + PLAN_VERSION + "）")
    lines.append("")
    lines.append("本表由 `scripts/build_mobilization_plans.py` 从 `assets/scenario` 前的只读资产 `assets/legacy/` 生成；运行时不读取 `old/`。")
    lines.append("")
    lines.append("## 一、总账交叉检查")
    lines.append("")
    lines.append("| 项目 | 结果 |")
    lines.append("|---|---:|")
    lines.append(f"| 唯一母 ID | {len({row['motherId'] for row in diff_rows})}（红 50、蓝 61） |")
    lines.append(f"| 红方 / 蓝方计划数 | {counts['red']} / {counts['blue']} |")
    lines.append(f"| 旧账总母建制 | {manifest['counts']['total']} |")
    lines.append(f"| 编制节点总数 | {manifest['counts']['formationNodes']} |")
    lines.append(f"| 已核定启用计划 | {counts['approved']}（NATO-5PD 样本） |")
    lines.append(f"| 待评审计划 | {counts['pending']} |")
    lines.append(f"| 未纳入 / 免动员 | {counts['notRequired']} |")
    lines.append(f"| 排除（资料不足） | {counts['excluded']} |")
    lines.append(f"| 未知 | {counts['unknown']} |")
    lines.append("")
    lines.append("交叉检查字段：`legacy-extract.json` 母账人员/逐型号库存、`formation.json` 递归合计与节点 ID、`deployments.json` 独立部署与离图条件、旧版 `legacyState.mobilize/readiness/plannedTotals`。")
    lines.append("")
    lines.append("### 未知项单列")
    lines.append("")
    lines.append("- 人员母账未知或未列：" + "、".join(unknown_personnel) + "。")
    lines.append("- 候选动员但缺少经核定目标：" + "、".join(missing_targets) + "。")
    lines.append("- 旧账未记录 `orderedHour` 的建制按未下令待命处理，不提前计时。")
    lines.append("- 23 个离图母建制无 H+0 坐标，保留入场条件，不倒填默认坐标。")
    lines.append("")
    lines.append("## 二、重点样本同期资料核查")
    lines.append("")
    lines.append("### NATO-5PD 西德第5装甲师")
    lines.append("")
    lines.append("| 栏目 | 核查结果 | 出处 / 日期 | 估算方法或待裁理由 |")
    lines.append("|---|---|---|---|")
    lines.append("| 平时实有 | 旧账 H+0：人员 21300，Leopard 1 202 辆，Marder 126 辆；共 20 个型号、逐型号母账见 `assets/legacy/units/NATO-5PD/` | 旧版《富尔达1980》0.7.0 `game_units/5PD/数据.json` → `men`、`_war_state.js`；2026-12-17 提取 | 旧牌显示/剧本值，非1980年8月点验；历史实有待 GM 复核 |")
    lines.append("| 战时编制 | 旧版 plan：Leopard 1 320、Marder 200、M109G 34→54 等 20 型号；人员按 60% 到位率推算 35500 | `legacy-extract.plannedTotals`；旧版 plan | 装备采用旧版 plan；人员仅按比例推算一次并标明估值；满编表年代口径待裁 |")
    lines.append("| 征召时限 | 旧账 `mobilize.full=120` 小时（约 30 个四小时回合） | `legacy-extract.legacyState.mobilize`；2026-12-17 提取 | 历史征召时限待用同期联邦国防军资料复核 |")
    lines.append("| 开局已动员工时 | 旧账未记录已动员工时；计划按剧本示例 `orderedHour=0`（H+0 下令）启用，首回合起计时 | `legacy-extract.legacyState.mobilize`；剧本样本假设 | 未下令待命计划不计时；该启动时刻为剧本样本参数，历史实际下令时刻待裁 |")
    lines.append("| 到场条件 | H+0 在图，部署实体 `NATO-5PD-main`，迪茨（西德）7.129643,50.613063；无离图入场条件 | `assets/legacy/units/NATO-5PD/deployments.json`、`legacy-extract.json` | 坐标沿旧版配准输出，仍需 GM 按地图核对；动员到位不改变部署位置 |")
    lines.append("")
    lines.append("参考依据沿用 `assets/legacy/units/NATO-5PD/review.md`：Bundeswehr Heeresstruktur 4 (1980) 模板（<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm>）。")
    lines.append("")
    lines.append("### WP-19MSD 东德第19摩步师")
    lines.append("")
    lines.append("| 栏目 | 核查结果 | 出处 / 日期 | 估算方法或待裁理由 |")
    lines.append("|---|---|---|---|")
    lines.append("| 平时实有 | 旧账人员未知；旧账标注“动员牌装备总数是补齐目标，不是开局可用量”；编制树人员 14506 为同类编制估算 | `assets/legacy/units/WP-19MSD/legacy-extract.json`、`formation.json` | 人员不能作为实有数；平时实有与开局到位量待核 |")
    lines.append("| 战时编制 | 旧账 27 型号：T-54/T-55 187、BMP-1 30、BTR-60/152 180、师属榴弹炮 54 等；旧账 `plannedTotals` 为空 | `legacy-extract.totals`；旧版兵牌数据与 1980 年代编制参考 | 旧账总数与开局 25% 口径冲突；不从 25% 反推目标，待 GM 裁定后才能启用 |")
    lines.append("| 征召时限 | 旧账 `mobilize.full=120`；`readinessBasis` 记“剧本起始25%，下令后120小时补齐至95%” | `legacy-extract.legacyState.mobilize/readinessBasis`；旧版 `东德第19摩步师/史料核对.md` | 120 小时为剧本参数；95% 与 100% 目标口径待裁 |")
    lines.append("| 开局已动员工时 | `orderedHour: null`，未下令待命，不提前计时 | `legacy-extract.legacyState.mobilize` | 国内动员编组，按裁判记录的动员命令计时；已动员工时为 0 |")
    lines.append("| 到场条件 | H+0 在图，部署实体 `WP-19MSD-main`，布尔格－瓦尔德弗里登 11.856281,52.270274，标注提前编成；本级为本土动员编组 | `assets/legacy/units/WP-19MSD/deployments.json`、`legacy-extract.json` | 动员到位不改变离图/部署与增援可用时刻 |")
    lines.append("")
    lines.append("参考依据沿用 `assets/legacy/units/WP-19MSD/review.md`：德国联邦档案馆 DVH 18-22、S. Lautsch 第5集团军与动员编制（后期旁证）、Gliederung der NVA-Land-SK 1980er（<https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf>）。")
    lines.append("")
    lines.append("## 三、按国家分批复核与版本化计划差异")
    lines.append("")
    countries: dict[str, list[dict]] = {}
    for row in diff_rows:
        countries.setdefault(row["country"], []).append(row)
    for country in sorted(countries):
        rows = countries[country]
        lines.append(f"### {country}（{len(rows)} 个母建制）")
        lines.append("")
        lines.append("| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |")
        lines.append("|---|---|---:|---:|---:|---|---|---|---|")
        for row in rows:
            rate = row["legacyInitial"] if row["legacyInitial"] is not None else "—"
            hours = row["legacyFullHours"] if row["legacyFullHours"] is not None else "—"
            arrived_p = row["arrivedPersonnel"] if row["arrivedPersonnel"] is not None else "未知"
            lines.append(
                "| "
                + " | ".join(
                    [
                        row["motherId"],
                        row["side"],
                        f"{rate}% / {hours}h",
                        str(arrived_p),
                        str(row["arrivedEquipment"]),
                        "有" if row["plannedTargetAvailable"] else "缺",
                        f"`{row['nodeRef']}`",
                        row["approval"],
                        row["pendingReason"] or "—",
                    ]
                )
                + " |"
            )
        lines.append("")
    lines.append("## 四、启用与待裁清单")
    lines.append("")
    lines.append("- 正式启用：仅 `approval=approved` 且剧本明确启动的计划。当前启用 NATO-5PD 剧本样本。")
    lines.append("- 待裁项：WP-19MSD 等缺目标或史料未核建制保持 `pending`，引擎读取时跳过，不把待裁值作为正式参数；需要 GM 裁定目标、启动时刻和历史口径后再提升为 approved。")
    lines.append("- 资格规则案例：缺编未列入计划的 WP-3A（旧账 88%，无动员计划）保持原余额；高充实率但已纳入且未完成的合成 95% 计划仍可继续动员，90% 仅作调查线索。")
    lines.append("")
    OUT_DOC.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    manifest = read_json(MANIFEST)
    plan_file, diff_rows = build_plans(manifest)
    OUT_PLAN.write_text(json.dumps(plan_file, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_doc(manifest, diff_rows, plan_file)
    print(f"wrote {OUT_PLAN.relative_to(ROOT)} ({len(plan_file['plans'])} plans) and {OUT_DOC.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
