# 旧版《富尔达 1980》H+0 部队补齐目录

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
