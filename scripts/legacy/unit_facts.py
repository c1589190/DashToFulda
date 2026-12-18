"""Extract H+0 mother-level facts from a legacy unit record."""

from __future__ import annotations

from typing import Any

from .classify import classify_name, identity_for_unit, map_echelon, parse_subunit_string
from .old_data import load_documents_paths, load_unit_references, px_to_lonlat
from .catalog import unit_for_model

def extract_unit_facts(
    uid: str,
    unit: dict[str, Any],
    *,
    affine: dict[str, list[float]],
    fulda_data: dict[str, dict[str, Any]],
    northag_data: dict[str, dict[str, Any]],
    first_echelon: dict[str, dict[str, Any]],
    alias_map: dict[str, list[str]],
    model_to_id: dict[str, str],
    item_metadata: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Extract the mother-level ledger without inventing lower-level data."""
    cname = unit.get("cname") or unit.get("name") or uid
    original_name = unit.get("name") or cname
    arm = unit.get("arm") or ""
    type_text = unit.get("type") or ""
    country, system = identity_for_unit(uid, cname, arm, type_text)
    echelon = map_echelon(unit.get("echelon"), cname, type_text)
    branch, type_key = classify_name(cname, arm, type_text)
    home_region = unit.get("homeRegion") or "hq"
    assigned_seat = f"{unit.get('side')}:{home_region}"

    aliases = [uid]
    for candidate in [unit.get("short"), unit.get("mapName")] + alias_map.get(uid, []):
        if candidate and candidate not in aliases:
            aliases.append(candidate)
    fdata = fulda_data.get(uid)
    ndata = northag_data.get(uid)
    if ndata:
        for key in ("short", "originalName", "original_name"):
            val = ndata.get(key)
            if isinstance(val, str) and val and val not in aliases:
                aliases.append(val)

    # Position and off-map metadata.
    x, y = unit.get("x"), unit.get("y")
    has_numeric_xy = isinstance(x, (int, float)) and isinstance(y, (int, float))
    on_map_flag = unit.get("onMap")
    not_arrived = unit.get("notArrived")
    has_arrival_base = "arrivalBase" in unit and unit.get("arrivalBase") is not None
    arrived_false = unit.get("arrived") is False
    placeholder = not has_numeric_xy or (x is not None and x <= 0) or (y is not None and y <= 0)
    # US 4ID's legacy x/y point is Fort Carson on the US grid, not the theater map.
    if uid in {"NATO-4ID"}:
        placeholder = True
    off_map = bool(
        on_map_flag is False
        or not_arrived is True
        or has_arrival_base
        or placeholder
        or (arrived_false and (on_map_flag is not True))
    )
    position: dict[str, Any] = {
        "system": "legacy-board-pixel",
        "status": "off_map" if off_map else "on_map",
        "loc": unit.get("loc"),
    }
    if has_numeric_xy:
        position["x"] = x
        position["y"] = y
        if not off_map:
            lon, lat = px_to_lonlat(affine, float(x), float(y))
            position["lon"] = lon
            position["lat"] = lat
            position["conversion"] = {
                "method": "legacy affine_quad.json quadratic polynomial (lon/lat)",
                "source": "old/.../地图/affine_quad.json",
                "placeNameCrossCheck": unit.get("loc"),
            }
    if unit.get("positionStatus"):
        position["positionStatus"] = unit.get("positionStatus")
    if unit.get("displayOffset"):
        position["displayOffset"] = unit.get("displayOffset")
    if unit.get("terrain"):
        position["terrain"] = unit.get("terrain")

    off_map_info: dict[str, Any] | None = None
    if off_map:
        off_map_info = {
            "reason": "not_on_map_at_h0",
            "status": unit.get("offMapStatus") or unit.get("positionStatus") or "off_map",
            "note": unit.get("positionStatus") or unit.get("offMapStatus"),
        }
        for key in ("arrivalBase", "arrival", "timedEntry", "notArrived", "reserve", "returning", "scenarioEarly", "mobilize", "readiness"):
            if unit.get(key) is not None:
                off_map_info[key] = unit.get(key)
        entry = unit.get("timedEntry")
        if isinstance(entry, dict) and isinstance(entry.get("x"), (int, float)) and isinstance(entry.get("y"), (int, float)):
            lon, lat = px_to_lonlat(affine, float(entry["x"]), float(entry["y"]))
            off_map_info["entryLocation"] = {
                "system": "legacy-board-pixel",
                "x": entry["x"],
                "y": entry["y"],
                "lon": lon,
                "lat": lat,
                "loc": entry.get("loc"),
                "hour": entry.get("hour"),
            }

    # Personnel: only explicit legacy auxiliary data counts as known mother total.
    personnel: dict[str, Any] = {"status": "unknown", "note": "旧版 H+0 统一账未列人员总数"}
    personnel_refs: list[dict[str, Any]] = []
    if isinstance(fdata, dict) and fdata.get("men") is not None:
        personnel = {
            "status": "known",
            "value": int(fdata["men"]),
            "source": {
                "kind": "legacy",
                "title": "旧版富尔达兵牌数据.json",
                "locator": f"{fdata.get('_path', '')} → men",
                "note": "旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数",
            },
        }
        personnel_refs.append({"source": fdata.get("_path"), "field": "men", "value": int(fdata["men"])})
    if isinstance(ndata, dict) and ndata.get("men") is not None:
        personnel = {
            "status": "known",
            "value": int(ndata["men"]),
            "source": {
                "kind": "legacy",
                "title": "旧版北德母版数据.json",
                "locator": f"{ndata.get('_path', '')} → men",
                "note": "旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数",
            },
        }
        personnel_refs.append({"source": ndata.get("_path"), "field": "men", "value": int(ndata["men"])})
    if not personnel_refs:
        # Match first-echelon auxiliary table by name containment.
        for fe in first_echelon.values():
            name_cn = fe.get("name_cn") or ""
            if name_cn and (name_cn in cname or cname.endswith(name_cn) or name_cn in original_name):
                val = fe.get("game_manpower")
                basis = "game_manpower"
                if val is None and isinstance(fe.get("strength"), dict):
                    val = fe["strength"].get("mob")
                    basis = "strength.mob"
                if val is not None:
                    personnel = {
                        "status": "known",
                        "value": int(val),
                        "source": {
                            "kind": "legacy",
                            "title": "旧版《第一梯队_units.json》",
                            "locator": f"units[{fe.get('id')}] → {basis}",
                            "note": "第一梯队汇编估算值，非1980年8月历史点验",
                        },
                    }
                    personnel_refs.append({"source": "初始部队状态/第一梯队_units.json", "field": basis, "value": int(val)})
                break
    if isinstance(ndata, dict) and ndata.get("historicalHeadcount") is not None:
        personnel["historicalReference"] = ndata["historicalHeadcount"]

    # Equipment and text groups.
    equipment_entries: list[dict[str, Any]] = []
    equipment_values: dict[str, int] = {}
    seen_models: dict[str, dict[str, Any]] = {}
    text_groups: list[dict[str, str]] = []
    for group in unit.get("equip") or []:
        k = group.get("k") or "其他"
        if "models" in group:
            for model in group["models"]:
                raw = str(model.get("model") or "").strip()
                if not raw:
                    continue
                eq_id = model_to_id.get(raw)
                if not eq_id:
                    raise RuntimeError(f"Unmapped legacy model {raw!r} in {uid}")
                n = model.get("n")
                if not isinstance(n, (int, float)) or isinstance(n, bool) or int(n) != n or n < 0:
                    raise RuntimeError(f"Invalid legacy count for {uid}/{raw}: {n!r}")
                n = int(n)
                meta = item_metadata.get(eq_id, {})
                if raw in seen_models:
                    # Same original string repeated in another group: keep once and annotate.
                    seen_models[raw]["legacyGroups"].append(k)
                    seen_models[raw]["quantity"]["value"] += n
                else:
                    entry = {
                        "originalModel": raw,
                        "equipmentId": eq_id,
                        "name": meta.get("legacyChineseNames", [raw])[0] if meta.get("legacyChineseNames") else raw,
                        "category": meta.get("category", "uncategorized"),
                        "legacyGroup": k,
                        "legacyGroups": [k],
                        "unit": meta.get("unit", unit_for_model(k, raw)),
                        "quantity": {"status": "known", "value": n},
                        "legacyEstimateFlag": bool(model.get("estimate")),
                        "legacyTypeSource": model.get("typeSource"),
                        "legacyCountBasis": model.get("countBasis"),
                        "legacyOriginalChineseName": model.get("cn"),
                    }
                    seen_models[raw] = entry
                    equipment_entries.append(entry)
                equipment_values[eq_id] = equipment_values.get(eq_id, 0) + n
        if group.get("text"):
            text_groups.append({
                "group": k,
                "text": str(group["text"]),
                "locator": f"game_units/_war_state.js → units[{uid}].equip[{k}].text",
            })

    # Planned/full inventory when H+0 ledger is intentionally zero (arrival groups).
    planned_totals = None
    if unit.get("plan"):
        planned_totals = {
            "source": {"kind": "legacy", "locator": f"game_units/_war_state.js → units[{uid}].plan"},
            "equipment": [],
        }
        for raw, n in unit["plan"].items():
            eq_id = model_to_id.get(raw)
            if not eq_id:
                continue
            meta = item_metadata.get(eq_id, {})
            planned_totals["equipment"].append({
                "originalModel": raw,
                "equipmentId": eq_id,
                "unit": meta.get("unit", "件"),
                "quantity": {"status": "known", "value": int(n)},
            })
        if not planned_totals["equipment"]:
            planned_totals = None

    # Raw subunits and subunitEquip entries for formation generation (still the legacy values).
    subunit_equip = []
    for idx, entry in enumerate(unit.get("subunitEquip") or []):
        if not isinstance(entry, dict):
            continue
        raw_name = str(entry.get("name") or "").strip()
        counts = {}
        for raw, n in (entry.get("counts") or {}).items():
            eq_id = model_to_id.get(raw)
            if not eq_id:
                raise RuntimeError(f"Unmapped legacy subunit model {raw!r} in {uid}")
            counts[eq_id] = int(n)
        is_aggregate = bool(entry.get("aggregateEstimate")) or raw_name.startswith("整牌推算")
        subunit_equip.append({
            "index": idx,
            "name": raw_name,
            "location": entry.get("location"),
            "counts": counts,
            "note": entry.get("note") or "",
            "aggregate": is_aggregate,
        })
    raw_subunits = []
    for idx, raw in enumerate(unit.get("subunits") or []):
        for name, loc, note in parse_subunit_string(str(raw)):
            raw_subunits.append({
                "index": idx,
                "original": str(raw),
                "name": name,
                "location": loc,
                "note": note,
            })

    # Readiness / game state.
    legacy_state = {
        "str": unit.get("str"),
        "morale": unit.get("morale"),
        "log": unit.get("log"),
        "contact": unit.get("contact"),
        "task": unit.get("task"),
        "lossLast": unit.get("lossLast"),
        "lossTotal": unit.get("lossTotal"),
        "lastDeductTurn": unit.get("lastDeductTurn"),
        "inventoryNote": unit.get("inventoryNote"),
        "readinessBasis": unit.get("readinessBasis"),
        "static": unit.get("static"),
        "displayOnly": unit.get("displayOnly"),
        "onMap": unit.get("onMap"),
        "deployed": unit.get("deployed"),
        "arrived": unit.get("arrived"),
        "commandOnly": unit.get("commandOnly"),
    }
    if unit.get("mobilize") is not None:
        legacy_state["mobilize"] = unit.get("mobilize")
    if unit.get("readiness") is not None:
        legacy_state["readiness"] = unit.get("readiness")
    if unit.get("parentCommand") is not None:
        legacy_state["parentCommand"] = unit.get("parentCommand")
    if unit.get("commandName") is not None:
        legacy_state["commandName"] = unit.get("commandName")

    # Documents and references.
    document_paths = load_documents_paths(unit)
    if fdata:
        for rel in (fdata.get("_path"),):
            if rel:
                document_paths.append({"title": "旧版兵牌数据", "path": f"../{rel}"})
    if ndata and isinstance(ndata, dict):
        rel = ndata.get("_path")
        if rel:
            document_paths.append({"title": "北德母版数据", "path": f"../{rel}"})
    references = load_unit_references(uid, northag_data)

    # Text-only groups and planned inventory create explicit gaps.
    gaps: list[str] = []
    if personnel.get("status") == "unknown":
        gaps.append("旧账未列人员总数；编制中的人员为按同类编制估算，非实有数")
    if text_groups:
        gaps.append("存在纯文字装备组，未计入数值库存：" + "；".join(f"{g['group']}: {g['text']}" for g in text_groups))
    if off_map:
        gaps.append("H+0 不在图或未到场；进入条件/入场时刻见 offMap 与 review.md")
    if placeholder and not off_map:
        gaps.append("旧账坐标为占位值，未转换")
    if any(not e["quantity"].get("value", 0) for e in equipment_entries):
        gaps.append("部分型号 H+0 数量为零（未到场/未取装），满编计划单列")
    gaps.append("历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md")
    if not raw_subunits:
        gaps.append("旧账未列下级番号明细")

    return {
        "schemaVersion": 1,
        "motherId": uid,
        "aliases": aliases,
        "name": cname,
        "originalName": original_name,
        "shortName": unit.get("short"),
        "side": unit.get("side"),
        "country": country,
        "system": system,
        "echelon": echelon,
        "legacyEchelon": unit.get("echelon"),
        "branch": branch,
        "type": type_text,
        "typeKey": type_key,
        "openingHour": 0,
        "campaignTurn": "H+0",
        "assignedSeat": assigned_seat,
        "homeRegion": home_region,
        "parentCommand": unit.get("parentCommand"),
        "commandName": unit.get("commandName"),
        "position": position,
        "offMap": off_map_info,
        "personnel": personnel,
        "personnelReferences": personnel_refs,
        "totals": {
            "personnel": personnel,
            "equipment": equipment_entries,
            "textGroups": text_groups,
        },
        "plannedTotals": planned_totals,
        "legacyState": legacy_state,
        "legacySubunits": raw_subunits,
        "legacySubunitEquip": subunit_equip,
        "source": {
            "kind": "legacy",
            "title": "《富尔达 1980》0.7.0 H+0 统一账",
            "locator": f"old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[{uid}]",
            "method": "只读提取 H+0 母建制字段、装备组与兵牌/分布资料；未修改旧包",
            "documents": document_paths,
            "references": references,
        },
        "scope": "H+0 母账全量数值库存与旧版开局面板；不把旧账估算当作1980年实有历史点验",
        "gaps": gaps,
        "readyForPlay": False,
        "_equipmentTotalsById": equipment_values,
    }
