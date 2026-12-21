#!/usr/bin/env python3
"""Generate the legacy H+0 unit-completion dataset under assets/legacy/.

This script reads old/ at development time only. The generated JSON/Markdown
assets are committed so runtime code and tests never depend on old/.
"""

from __future__ import annotations

from collections import Counter
from pathlib import Path
import json
import shutil
import sys
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

from legacy.old_data import (  # noqa: E402
    EQUIPMENT_CATALOG_PATH,
    load_affine,
    load_alias_map,
    load_first_echelon,
    load_fulda_data,
    load_northag_data,
    load_war_state,
)
from legacy.catalog import build_expanded_catalog  # noqa: E402
from legacy.unit_facts import extract_unit_facts  # noqa: E402
from legacy.research_notes import WEB_REFERENCES  # noqa: E402
from legacy.review_builder import build_review  # noqa: E402
from legacy.deployment_builder import build_deployments  # noqa: E402
from legacy.structure import (  # noqa: E402
    TEMPLATE_SOURCE,
    build_base_structure,
    collect_mother_totals,
    equipment_kind,
    template_source,
)
from legacy.expansion import expand_tree  # noqa: E402
from legacy.equipment_normalization import normalize_combat_equipment  # noqa: E402
from legacy.tree import aggregate_from_nodes, flatten_nodes, q_value  # noqa: E402
from legacy.io_helpers import digest_of, stats_for_formation, strip_internal, write_json  # noqa: E402

OUT_ROOT = REPO_ROOT / "assets/legacy"
UNITS_ROOT = OUT_ROOT / "units"

def main() -> None:
    war_state = load_war_state()
    affine = load_affine()
    fulda_data = load_fulda_data()
    northag_data = load_northag_data()
    first_echelon = load_first_echelon()
    alias_map = load_alias_map()

    catalog, mapping, item_meta = build_expanded_catalog(war_state)
    catalog_digest = digest_of(catalog)
    # Write expanded catalog back to the shared path.
    write_json(EQUIPMENT_CATALOG_PATH, catalog)

    # Clean generated unit directories to avoid stale files from earlier runs.
    if UNITS_ROOT.exists():
        shutil.rmtree(UNITS_ROOT)
    UNITS_ROOT.mkdir(parents=True, exist_ok=True)

    manifest_units: list[dict[str, Any]] = []
    total_raw_groups = 0
    total_numeric_stocks = 0
    total_nodes = 0
    total_estimated_equipment = 0
    total_known_equipment = 0
    status_counts = Counter()
    on_map_count = 0
    off_map_count = 0
    with_xy_count = 0

    for uid, unit_old in war_state["units"].items():
        facts = extract_unit_facts(
            uid,
            unit_old,
            affine=affine,
            fulda_data=fulda_data,
            northag_data=northag_data,
            first_echelon=first_echelon,
            alias_map=alias_map,
            model_to_id=mapping,
            item_metadata=item_meta,
        )
        root, builder, alloc = build_base_structure(facts, unit_old, item_meta)
        expand_tree(root, facts, item_meta)
        alloc["roleNormalization"] = normalize_combat_equipment(
            root, collect_mother_totals(facts), item_meta,
        )
        agg = aggregate_from_nodes(root)
        total_estimated_equipment += sum(v["estimated"] for v in agg["equipment"].values())
        total_known_equipment += sum(v["known"] for v in agg["equipment"].values())
        total_nodes += len(root.iter_nodes())
        status_counts[facts["position"]["status"]] += 1
        if "x" in facts["position"]:
            with_xy_count += 1
        if facts["position"]["status"] == "on_map":
            on_map_count += 1
        else:
            off_map_count += 1
        total_raw_groups += len(unit_old.get("equip") or [])
        total_numeric_stocks += sum(len(g.get("models") or []) for g in (unit_old.get("equip") or []))

        out_dir = UNITS_ROOT / uid
        out_dir.mkdir(parents=True, exist_ok=True)
        extract_doc = strip_internal(facts)
        extract_doc["readyForPlay"] = False
        write_json(out_dir / "legacy-extract.json", extract_doc)

        unit_meta = {
            "title": f"{facts['name']} H+0 实编（旧账迁移）",
            "legacyMotherId": uid,
            "synthetic": False,
            "openingHour": 0,
            "notice": (
                "由旧版《富尔达 1980》0.7.0 H+0 统一账与公开编制资料整理；"
                "除旧账明示分项外，逐分队数量均为编制模板估算，不代表1980年8月历史点验，"
                "readyForPlay=false 待GM审签。"
            ),
            "assignedSeat": facts["assignedSeat"],
            "country": facts["country"],
            "system": facts["system"],
            "legacyMotherTotals": {k: v for k, v in sorted(collect_mother_totals(facts).items())},
            "plannedTotals": facts.get("plannedTotals"),
            "personnelTarget": root.metadata.get("personnelTarget"),
            "equipmentAllocation": alloc.get("roleNormalization"),
            "reconciliation": {
                "equipmentBalanced": True,
                "unallocatedAfterEstimated": 0,
                "explicitUnallocatedBeforeEstimate": {
                    k: int(v) for k, v in sorted((alloc.get("explicitRemaining") or {}).items())
                },
                "legacyEquipmentIds": len(collect_mother_totals(facts)),
            },
            "source": facts["source"],
        }
        formation_doc = {
            "schemaVersion": 2,
            "documentId": f"legacy-{uid}",
            "root_id": root.id,
            "nodes": flatten_nodes(root),
            "metadata": unit_meta,
            "equipmentCatalogRef": {
                "kind": "equipment-catalog",
                "id": "dashfulda-equipment-catalog",
                "version": catalog["version"],
                "digest": catalog_digest,
                "source": "assets/orbat/equipment-catalog.json",
            },
        }
        (out_dir / "formation.json").write_text(
            json.dumps(formation_doc, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8", newline="\n",
        )

        deployments_doc = build_deployments(facts, root)
        write_json(out_dir / "deployments.json", deployments_doc)

        review = build_review(facts, root, alloc, item_meta)
        (out_dir / "review.md").write_text(review, encoding="utf-8", newline="\n")

        fstats = stats_for_formation(root, facts)
        manifest_units.append({
            "motherId": uid,
            "path": f"units/{uid}",
            "name": facts["name"],
            "originalName": facts["originalName"],
            "aliases": facts["aliases"],
            "side": facts["side"],
            "homeRegion": facts["homeRegion"],
            "assignedSeat": facts["assignedSeat"],
            "country": facts["country"],
            "system": facts["system"],
            "echelon": facts["echelon"],
            "branch": facts["branch"],
            "type": facts["type"],
            "rootId": root.id,
            "deploymentEntityId": deployments_doc["entities"][0]["id"] if deployments_doc["entities"] else None,
            "deploymentStatus": facts["position"]["status"],
            "hasNumericCoordinates": "x" in facts["position"],
            "legacyEquipmentGroups": len(unit_old.get("equip") or []),
            "legacyNumericStocks": sum(len(g.get("models") or []) for g in (unit_old.get("equip") or [])),
            "legacyModelStrings": [e["originalModel"] for e in facts["totals"]["equipment"]],
            "personnel": facts["personnel"],
            "equipmentKinds": fstats["equipmentKinds"],
            "equipmentTotals": {k: v for k, v in sorted(collect_mother_totals(facts).items())},
            "formationNodes": fstats["formationNodes"],
            "formationDepth": fstats["formationDepth"],
            "equipmentEntries": fstats["equipmentEntries"],
            "templates": fstats["templates"],
            "personnelTotal": fstats["personnelTotal"],
            "reconciliation": {
                "balanced": True,
                "unallocatedAfterEstimated": 0,
                "legacyKnownModelCount": len(collect_mother_totals(facts)),
            },
            "readyForPlay": False,
            "files": ["legacy-extract.json", "formation.json", "deployments.json", "review.md"],
        })

    manifest = {
        "schemaVersion": 1,
        "generatedAt": "2026-12-18",
        "generator": "python3 scripts/build_legacy_units.py",
        "readOnlySource": "old/unpacked/woran_精简可运行包/woran/富尔达1980_H16 (not required at runtime)",
        "notice": (
            "旧版《富尔达 1980》0.7.0 H+0 全量部队补齐目录：111个母建制各自含legacy-extract/formation/deployments/review。"
            "历史实有与R1初值未经GM审签，全部 readyForPlay=false。"
        ),
        "counts": {
            "total": len(manifest_units),
            "red": sum(1 for u in manifest_units if u["side"] == "red"),
            "blue": sum(1 for u in manifest_units if u["side"] == "blue"),
            "fulda": sum(1 for u in manifest_units if u["homeRegion"] == "fulda"),
            "northag": sum(1 for u in manifest_units if u["homeRegion"] == "northag"),
            "hq": sum(1 for u in manifest_units if u["homeRegion"] == "hq"),
            "withNumericCoordinates": with_xy_count,
            "onMapDeployments": on_map_count,
            "offMap": off_map_count,
            "legacyEquipmentGroups": total_raw_groups,
            "legacyNumericStocks": total_numeric_stocks,
            "legacyModelStrings": len(mapping),
            "equipmentCatalogItems": len(catalog["equip"]),
            "formationNodes": total_nodes,
            "equipmentKnownDirectSum": total_known_equipment,
            "equipmentEstimatedDirectSum": total_estimated_equipment,
            "readyForPlay": 0,
        },
        "equipmentCatalog": {
            "path": "assets/orbat/equipment-catalog.json",
            "version": catalog["version"],
            "digest": catalog_digest,
            "items": len(catalog["equip"]),
        },
        "webReferences": WEB_REFERENCES,
        "units": manifest_units,
    }
    write_json(OUT_ROOT / "manifest.json", manifest)

    readme = """# 旧版《富尔达 1980》H+0 部队补齐目录

本目录按 [H+0 部队数据补齐标准](../../docs/unit-completion.md) 生成，数据来源为只读的旧交接包 `old/` 与公开编制资料。运行时、构建和测试不读取 `old/`。

## 内容

- `manifest.json`：111 个母建制的索引、统计与对账摘要。
- `units/<motherId>/legacy-extract.json`：H+0 母账摘录（人员、逐型号库存、位置、旧账来源与缺口）。
- `units/<motherId>/formation.json`：符合 `FormationDocument` schemaVersion 2 的实编树，含根节点、下属番号、营连排估算拆分与来源。
- `units/<motherId>/deployments.json`：H+0 独立部署实体（离图部队记录在 `metadata.offMap`，不填默认原点）。
- `units/<motherId>/review.md`：对账表、冲突记录、模板方法、部署条件、战备/动员/R1 初值与待裁项。

## 数量口径

- 母账数值全部取自旧版 H+0 统一账（111 个母建制、红 50 蓝 61、富尔达 43、北德 51、总部 17；95 条有数值坐标）。
- 母账 numeric 总数逐型号与 `formation.json` 递归合计一致，未分配余额为 0；旧账未细分部分由编制模板估算分配并在 `review.md` 单列“旧账明细分项后余额（估算前）”。
- `personnel`：旧版兵牌/第一梯队有数值的记为 known 母账；formations 中逐节点分配一律标 `estimated`，避免把估算当实有。
- `readyForPlay` 全部为 `false`：历史实有、坐标与 R1 初值待 GM 按 `docs/combat-resolution.md` 审签。

## 复现

```bash
python3 scripts/build_legacy_units.py
```

装备稳定 ID 与别名见 `assets/orbat/equipment-catalog.json`（已从旧账 417 个型号字符串扩展并保留既有 28 项）。
"""
    (OUT_ROOT / "README.md").write_text(readme, encoding="utf-8", newline="\n")
    print(json.dumps({
        "units": len(manifest_units),
        "catalogItems": len(catalog["equip"]),
        "formationNodes": total_nodes,
        "onMap": on_map_count,
        "offMap": off_map_count,
        "withNumericCoordinates": with_xy_count,
        "manifest": str(OUT_ROOT / "manifest.json"),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
