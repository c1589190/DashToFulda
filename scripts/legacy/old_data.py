"""Read-only extraction of the legacy Fulda 1980 H+0 package.

The generator is a development-time migration tool. Runtime code never imports
or reads old/; it only consumes the generated assets under assets/legacy/.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from pathlib import Path
import glob
import hashlib
import json
import re
from typing import Any

from .classify import (
    classify_name,
    clean_display_name,
    identity_for_unit,
    map_echelon,
    parse_location_suffix,
    parse_subunit_string,
    split_combined_names,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
OLD_BASE = REPO_ROOT / "old/unpacked/woran_精简可运行包/woran"
OLD_FULDA = OLD_BASE / "富尔达1980_H16"
OLD_NORTHAG = OLD_FULDA / "北德兵牌"
OLD_NORTHAG_UNITS = OLD_NORTHAG / "game_units"
OLD_MASTER = OLD_NORTHAG / "初始部队状态/游戏母版数据"

EQUIPMENT_CATALOG_PATH = REPO_ROOT / "assets/orbat/equipment-catalog.json"


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def load_war_state() -> dict[str, Any]:
    text = read_text(OLD_FULDA / "game_units/_war_state.js")
    match = re.search(r"window\.WAR_STATE\s*=\s*(\{.*\});?\s*$", text, re.S)
    if not match:
        raise RuntimeError("Cannot locate window.WAR_STATE in legacy package")
    return json.loads(match.group(1))


def load_affine() -> dict[str, list[float]]:
    return json.loads(read_text(OLD_FULDA / "地图/affine_quad.json"))


def px_to_lonlat(affine: dict[str, list[float]], x: float, y: float) -> tuple[float, float]:
    lon_c = affine["lon"]
    lat_c = affine["lat"]
    lon = lon_c[0] + lon_c[1] * x + lon_c[2] * y + lon_c[3] * x * x + lon_c[4] * x * y + lon_c[5] * y * y
    lat = lat_c[0] + lat_c[1] * x + lat_c[2] * y + lat_c[3] * x * x + lat_c[4] * x * y + lat_c[5] * y * y
    return round(lon, 6), round(lat, 6)


def load_fulda_data() -> dict[str, dict[str, Any]]:
    """Map mother ID -> data JSON from the 43 Fulda unit folders."""
    result: dict[str, dict[str, Any]] = {}
    for path_str in glob.glob(str(OLD_FULDA / "game_units/*/数据.json")):
        path = Path(path_str)
        data = json.loads(read_text(path))
        uid = data.get("id")
        if uid:
            data["_path"] = path.relative_to(OLD_FULDA).as_posix()
            result[uid] = data
    return result


def load_northag_data() -> dict[str, dict[str, Any]]:
    """Map mother ID -> data JSON from the 63 Northag master folders."""
    result: dict[str, dict[str, Any]] = {}
    for path_str in glob.glob(str(OLD_MASTER / "*/数据.json")):
        path = Path(path_str)
        data = json.loads(read_text(path))
        uid = data.get("id")
        if uid:
            data["_path"] = path.relative_to(OLD_FULDA).as_posix()
            data["_dirName"] = path.parent.name
            result[uid] = data
    return result


def load_first_echelon() -> dict[str, dict[str, Any]]:
    data = json.loads(read_text(OLD_FULDA / "初始部队状态/第一梯队_units.json"))
    return {entry["id"]: entry for entry in data.get("units", [])}


def load_alias_map() -> dict[str, list[str]]:
    """Map mother ID -> directory short names found in legacy state folders."""
    aliases: dict[str, list[str]] = defaultdict(list)
    for folder in [OLD_FULDA / "game_units", OLD_NORTHAG_UNITS]:
        if not folder.exists():
            continue
        for path in sorted(folder.glob("*/state.js")):
            text = read_text(path)
            match = re.search(r'id:\s*"([^"]+)"', text)
            if not match:
                continue
            uid = match.group(1)
            short = path.parent.name
            if short not in aliases[uid]:
                aliases[uid].append(short)
    return aliases


def load_documents_paths(unit: dict[str, Any]) -> list[dict[str, str]]:
    docs = []
    for item in unit.get("documents") or []:
        if isinstance(item, list) and len(item) >= 2:
            docs.append({"title": str(item[0]), "path": str(item[1])})
    return docs


def load_unit_references(uid: str, northag: dict[str, dict[str, Any]]) -> list[dict[str, str]]:
    refs: list[dict[str, str]] = []
    data = northag.get(uid)
    if not data:
        return refs
    for source in data.get("sources") or []:
        if isinstance(source, dict):
            title = source.get("title") or source.get("name") or ""
            url = source.get("url") or ""
            if title or url:
                refs.append({"title": str(title), "url": str(url)})
        elif isinstance(source, str):
            refs.append({"title": source, "url": ""})
    return refs


# ---------------------------------------------------------------------------
# Legacy unit extraction
