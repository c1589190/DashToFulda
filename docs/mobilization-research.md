# 双方动员资料核查表（版本化计划 mobilization-0.1.0）

本表由 `scripts/build_mobilization_plans.py` 从 `assets/scenario` 前的只读资产 `assets/legacy/` 生成；运行时不读取 `old/`。

## 一、总账交叉检查

| 项目 | 结果 |
|---|---:|
| 唯一母 ID | 111（红 50、蓝 61） |
| 红方 / 蓝方计划数 | 50 / 61 |
| 旧账总母建制 | 111 |
| 编制节点总数 | 26407 |
| 已核定启用计划 | 1（NATO-5PD 样本） |
| 待评审计划 | 12 |
| 未纳入 / 免动员 | 83 |
| 排除（资料不足） | 0 |
| 未知 | 15 |

交叉检查字段：`legacy-extract.json` 母账人员/逐型号库存、`formation.json` 递归合计与节点 ID、`deployments.json` 独立部署与离图条件、旧版 `legacyState.mobilize/readiness/plannedTotals`。

### 未知项单列

- 人员母账未知或未列：NATO-AIR-B52、NATO-AIR-CAP、NATO-AIR-CAS、NATO-AIR-SPEC、NATO-BE10IB、NATO-BE12IB、NATO-BE16AD、NATO-BE1ID、NATO-DKJUT、NATO-EUROA、NATO-NATOAUX、NATO-NATOTRANS、NATO-NL101IB、NATO-NL1CSUP、NATO-NL1MD、NATO-NL4MD、NATO-NL5MD、NATO-UK1AD、NATO-UK1ART、NATO-UK1CSUP、NATO-UK24IB、NATO-UK2AD、NATO-UK4AD、NATO-US1CD、NATO-US212FA、NATO-US2AD、NATO-US3ACR、NATO-US3CSUP、NATO-US5MD、NATO-USUKAIR、NATO-WBGD、NATO-WG11PGD、NATO-WG1CSUP、NATO-WG1PGD、NATO-WG26AB、NATO-WG27AB、NATO-WG6PGD、NATO-WG7PGD、NATO-WGNAVAL、NATO-WGNORTHAIR、WP-10GTD、WP-10MSD、WP-12GTD、WP-14GMRD、WP-16GTD、WP-17MSD、WP-19MSD、WP-1MSD、WP-207MRD、WP-20GASUP、WP-20MSD、WP-21MRD、WP-25TD、WP-2GTA、WP-2GTASUP、WP-34ART、WP-35MRD、WP-3CAASUP、WP-3LVD、WP-40FJB、WP-47GTD、WP-5ASUP、WP-6GMRD、WP-6OMSB、WP-8MSD、WP-94GMRD、WP-9PD、WP-AIR-CAP、WP-AIR-CAS、WP-AIR-PVO、WP-AIR-SPEC、WP-EGTRANS、WP-GKN、WP-SOVTRANS。
- 候选动员但缺少经核定目标：NATO-BE16AD、NATO-WG11PGD、NATO-WG1PGD、NATO-WG3PD、NATO-WG6PGD、NATO-WG7PGD、WP-10MSD、WP-17MSD、WP-19MSD、WP-20MSD。
- 旧账未记录 `orderedHour` 的建制按未下令待命处理，不提前计时。
- 23 个离图母建制无 H+0 坐标，保留入场条件，不倒填默认坐标。

## 二、重点样本同期资料核查

### NATO-5PD 西德第5装甲师

| 栏目 | 核查结果 | 出处 / 日期 | 估算方法或待裁理由 |
|---|---|---|---|
| 平时实有 | 旧账 H+0：人员 21300，Leopard 1 202 辆，Marder 126 辆；共 20 个型号、逐型号母账见 `assets/legacy/units/NATO-5PD/` | 旧版《富尔达1980》0.7.0 `game_units/5PD/数据.json` → `men`、`_war_state.js`；2026-12-17 提取 | 旧牌显示/剧本值，非1980年8月点验；历史实有待 GM 复核 |
| 战时编制 | 旧版 plan：Leopard 1 320、Marder 200、M109G 34→54 等 20 型号；人员按 60% 到位率推算 35500 | `legacy-extract.plannedTotals`；旧版 plan | 装备采用旧版 plan；人员仅按比例推算一次并标明估值；满编表年代口径待裁 |
| 征召时限 | 旧账 `mobilize.full=120` 小时（约 30 个四小时回合） | `legacy-extract.legacyState.mobilize`；2026-12-17 提取 | 历史征召时限待用同期联邦国防军资料复核 |
| 开局已动员工时 | 旧账未记录已动员工时；计划按剧本示例 `orderedHour=0`（H+0 下令）启用，首回合起计时 | `legacy-extract.legacyState.mobilize`；剧本样本假设 | 未下令待命计划不计时；该启动时刻为剧本样本参数，历史实际下令时刻待裁 |
| 到场条件 | H+0 在图，部署实体 `NATO-5PD-main`，迪茨（西德）7.129643,50.613063；无离图入场条件 | `assets/legacy/units/NATO-5PD/deployments.json`、`legacy-extract.json` | 坐标沿旧版配准输出，仍需 GM 按地图核对；动员到位不改变部署位置 |

参考依据沿用 `assets/legacy/units/NATO-5PD/review.md`：Bundeswehr Heeresstruktur 4 (1980) 模板（<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm>）。

### WP-19MSD 东德第19摩步师

| 栏目 | 核查结果 | 出处 / 日期 | 估算方法或待裁理由 |
|---|---|---|---|
| 平时实有 | 旧账人员未知；旧账标注“动员牌装备总数是补齐目标，不是开局可用量”；编制树人员 14506 为同类编制估算 | `assets/legacy/units/WP-19MSD/legacy-extract.json`、`formation.json` | 人员不能作为实有数；平时实有与开局到位量待核 |
| 战时编制 | 旧账 27 型号：T-54/T-55 187、BMP-1 30、BTR-60/152 180、师属榴弹炮 54 等；旧账 `plannedTotals` 为空 | `legacy-extract.totals`；旧版兵牌数据与 1980 年代编制参考 | 旧账总数与开局 25% 口径冲突；不从 25% 反推目标，待 GM 裁定后才能启用 |
| 征召时限 | 旧账 `mobilize.full=120`；`readinessBasis` 记“剧本起始25%，下令后120小时补齐至95%” | `legacy-extract.legacyState.mobilize/readinessBasis`；旧版 `东德第19摩步师/史料核对.md` | 120 小时为剧本参数；95% 与 100% 目标口径待裁 |
| 开局已动员工时 | `orderedHour: null`，未下令待命，不提前计时 | `legacy-extract.legacyState.mobilize` | 国内动员编组，按裁判记录的动员命令计时；已动员工时为 0 |
| 到场条件 | H+0 在图，部署实体 `WP-19MSD-main`，布尔格－瓦尔德弗里登 11.856281,52.270274，标注提前编成；本级为本土动员编组 | `assets/legacy/units/WP-19MSD/deployments.json`、`legacy-extract.json` | 动员到位不改变离图/部署与增援可用时刻 |

参考依据沿用 `assets/legacy/units/WP-19MSD/review.md`：德国联邦档案馆 DVH 18-22、S. Lautsch 第5集团军与动员编制（后期旁证）、Gliederung der NVA-Land-SK 1980er（<https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf>）。

## 三、按国家分批复核与版本化计划差异

### BEL（4 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-BE10IB | blue | —% / —h | 未知 | 456 | 缺 | `NATO-BE10IB` | unknown | — |
| NATO-BE12IB | blue | —% / —h | 未知 | 364 | 缺 | `NATO-BE12IB` | unknown | — |
| NATO-BE16AD | blue | 80% / 72.0h | 未知 | 1182 | 缺 | `NATO-BE16AD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| NATO-BE1ID | blue | —% / —h | 未知 | 1052 | 缺 | `NATO-BE1ID` | unknown | — |

### CAN（1 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-1CAG | blue | —% / —h | 132 | 36 | 有 | `NATO-1CAG` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### DNK（1 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-DKJUT | blue | —% / —h | 未知 | 1290 | 缺 | `NATO-DKJUT` | unknown | — |

### FRG（16 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-12PD | blue | 55% / 120.0h | 21300 | 1363 | 有 | `NATO-12PD` | pending | 史料复核批次未完成；保留差异表数值但不作为正式启用参数 |
| NATO-2LWD | blue | —% / —h | 404 | 162 | 缺 | `NATO-2LWD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-2PGD | blue | 65% / 96.0h | 19800 | 1615 | 有 | `NATO-2PGD` | pending | 史料复核批次未完成；保留差异表数值但不作为正式启用参数 |
| NATO-4LWD | blue | —% / —h | 332 | 126 | 缺 | `NATO-4LWD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-5PD | blue | 60% / 120.0h | 21300 | 1484 | 有 | `NATO-5PD` | approved | — |
| NATO-IIICORPS | blue | —% / —h | 7000 | 780 | 缺 | `NATO-IIICORPS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-WG11PGD | blue | 65% / 96.0h | 未知 | 2230 | 缺 | `NATO-WG11PGD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| NATO-WG1CSUP | blue | —% / —h | 未知 | 867 | 缺 | `NATO-WG1CSUP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-WG1PGD | blue | 65% / 96.0h | 未知 | 2284 | 缺 | `NATO-WG1PGD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| NATO-WG26AB | blue | —% / —h | 未知 | 286 | 缺 | `NATO-WG26AB` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-WG27AB | blue | —% / —h | 未知 | 286 | 缺 | `NATO-WG27AB` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-WG3PD | blue | 70% / 96.0h | 16500 | 2230 | 缺 | `NATO-WG3PD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| NATO-WG6PGD | blue | 65% / 96.0h | 未知 | 2002 | 缺 | `NATO-WG6PGD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| NATO-WG7PGD | blue | 60% / 120.0h | 未知 | 2206 | 缺 | `NATO-WG7PGD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| NATO-WGNAVAL | blue | —% / —h | 未知 | 153 | 缺 | `NATO-WGNAVAL` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-WGNORTHAIR | blue | —% / —h | 未知 | 72 | 缺 | `NATO-WGNORTHAIR` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### GBR（6 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-UK1AD | blue | —% / —h | 未知 | 1491 | 缺 | `NATO-UK1AD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-UK1ART | blue | —% / —h | 未知 | 633 | 缺 | `NATO-UK1ART` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-UK24IB | blue | —% / —h | 未知 | 513 | 缺 | `NATO-UK24IB` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-UK2AD | blue | —% / —h | 未知 | 1475 | 缺 | `NATO-UK2AD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-UK3AD | blue | —% / —h | 16500 | 1475 | 缺 | `NATO-UK3AD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-UK4AD | blue | —% / —h | 未知 | 1475 | 缺 | `NATO-UK4AD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### GDR（17 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| WP-10MSD | red | 40% / 96.0h | 未知 | 1950 | 缺 | `WP-10MSD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| WP-11MSD | red | —% / —h | 14506 | 1850 | 缺 | `WP-11MSD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-17MSD | red | 40% / 96.0h | 未知 | 1950 | 缺 | `WP-17MSD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| WP-19MSD | red | 25% / 120.0h | 未知 | 1950 | 缺 | `WP-19MSD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| WP-1MSD | red | —% / —h | 未知 | 1950 | 缺 | `WP-1MSD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-20MSD | red | 40% / 96.0h | 未知 | 1950 | 缺 | `WP-20MSD` | pending | 缺少经核定目标（旧账 plannedTotals 为空；旧账动员牌总数与 H+0 到位口径冲突，禁止反推） |
| WP-3A | red | —% / —h | 5000 | 590 | 缺 | `WP-3A` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-3LVD | red | —% / —h | 未知 | 675 | 缺 | `WP-3LVD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-40FJB | red | —% / —h | 未知 | 27 | 缺 | `WP-40FJB` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-4MSD | red | —% / —h | 14506 | 1850 | 缺 | `WP-4MSD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-5ASUP | red | —% / —h | 未知 | 613 | 缺 | `WP-5ASUP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-7PD | red | —% / —h | 13000 | 1738 | 缺 | `WP-7PD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-8MSD | red | —% / —h | 未知 | 1898 | 缺 | `WP-8MSD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-9PD | red | —% / —h | 未知 | 1786 | 缺 | `WP-9PD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-EGAF | red | —% / —h | 39000 | 1013 | 缺 | `WP-EGAF` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-EGTRANS | red | —% / —h | 未知 | 68 | 缺 | `WP-EGTRANS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-GKN | red | —% / —h | 未知 | 617 | 缺 | `WP-GKN` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### MULTI（4 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-EUROA | blue | —% / —h | 未知 | 549 | 缺 | `NATO-EUROA` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-NATOAUX | blue | —% / —h | 未知 | 18 | 缺 | `NATO-NATOAUX` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-NATOTRANS | blue | —% / —h | 未知 | 78 | 缺 | `NATO-NATOTRANS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-UK1CSUP | blue | —% / —h | 未知 | 1229 | 缺 | `NATO-UK1CSUP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### NLD（5 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-NL101IB | blue | —% / —h | 未知 | 528 | 缺 | `NATO-NL101IB` | unknown | — |
| NATO-NL1CSUP | blue | —% / —h | 未知 | 1666 | 缺 | `NATO-NL1CSUP` | unknown | — |
| NATO-NL1MD | blue | —% / —h | 未知 | 2173 | 缺 | `NATO-NL1MD` | unknown | — |
| NATO-NL4MD | blue | —% / —h | 未知 | 2235 | 缺 | `NATO-NL4MD` | unknown | — |
| NATO-NL5MD | blue | —% / —h | 未知 | 2147 | 缺 | `NATO-NL5MD` | unknown | — |

### UNKNOWN（1 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-WBGD | blue | —% / —h | 未知 | 944 | 缺 | `NATO-WBGD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### USA（23 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| NATO-11ACR | blue | —% / —h | 4500 | 1165 | 缺 | `NATO-11ACR` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-2ACR | blue | 95% / 24.0h | 14760 | 1165 | 有 | `NATO-2ACR` | not-required | — |
| NATO-3AD | blue | —% / —h | 16000 | 3130 | 缺 | `NATO-3AD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-3ID | blue | 90% / 48.0h | 31320 | 3184 | 有 | `NATO-3ID` | not-required | — |
| NATO-4ID | blue | —% / —h | 18000 | 0 | 有 | `NATO-4ID` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-8ID | blue | —% / —h | 18000 | 3362 | 缺 | `NATO-8ID` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-AIR-B52 | blue | —% / —h | 未知 | 0 | 有 | `NATO-AIR-B52` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-AIR-CAP | blue | —% / —h | 未知 | 192 | 缺 | `NATO-AIR-CAP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-AIR-CAS | blue | —% / —h | 未知 | 144 | 缺 | `NATO-AIR-CAS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-AIR-SPEC | blue | —% / —h | 未知 | 35 | 缺 | `NATO-AIR-SPEC` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-CCA | blue | —% / —h | 252 | 0 | 有 | `NATO-CCA` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-CCF | blue | —% / —h | 252 | 0 | 有 | `NATO-CCF` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-RRF | blue | —% / —h | 348 | 0 | 有 | `NATO-RRF` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-RRS | blue | —% / —h | 264 | 0 | 有 | `NATO-RRS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-SAM | blue | —% / —h | 5500 | 534 | 缺 | `NATO-SAM` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-US1CD | blue | —% / —h | 未知 | 2670 | 缺 | `NATO-US1CD` | unknown | — |
| NATO-US212FA | blue | —% / —h | 未知 | 346 | 缺 | `NATO-US212FA` | unknown | — |
| NATO-US2AD | blue | —% / —h | 未知 | 1036 | 缺 | `NATO-US2AD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-US3ACR | blue | —% / —h | 未知 | 1020 | 缺 | `NATO-US3ACR` | unknown | — |
| NATO-US3CSUP | blue | —% / —h | 未知 | 1140 | 缺 | `NATO-US3CSUP` | unknown | — |
| NATO-US5MD | blue | —% / —h | 未知 | 2792 | 缺 | `NATO-US5MD` | unknown | — |
| NATO-USUKAIR | blue | —% / —h | 未知 | 126 | 缺 | `NATO-USUKAIR` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| NATO-VCORPS | blue | —% / —h | 8500 | 1308 | 缺 | `NATO-VCORPS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

### USSR（33 个母建制）

| 母 ID | 阵营 | 旧开局率/满编工时 | 已到人员 | 已到装备件数 | 目标可得 | 节点引用 | 审批状态 | 差异/待裁 |
|---|---|---:|---:|---:|---|---|---|---|
| WP-10GTD | red | —% / —h | 未知 | 1877 | 缺 | `WP-10GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-11GTD | red | —% / —h | 11500 | 1880 | 缺 | `WP-11GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-12GTD | red | —% / —h | 未知 | 1913 | 缺 | `WP-12GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-14GMRD | red | —% / —h | 未知 | 2175 | 缺 | `WP-14GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-16GTD | red | —% / —h | 未知 | 1913 | 缺 | `WP-16GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-1GTAHQ | red | —% / —h | 6500 | 684 | 缺 | `WP-1GTAHQ` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-207MRD | red | —% / —h | 未知 | 2079 | 缺 | `WP-207MRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-20GASUP | red | —% / —h | 未知 | 573 | 缺 | `WP-20GASUP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-20GMRD | red | —% / —h | 13000 | 2537 | 缺 | `WP-20GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-21MRD | red | —% / —h | 未知 | 2079 | 缺 | `WP-21MRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-25TD | red | —% / —h | 未知 | 1913 | 缺 | `WP-25TD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-27GMRD | red | —% / —h | 13500 | 2293 | 缺 | `WP-27GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-2GTA | red | —% / —h | 未知 | 0 | 缺 | `WP-2GTA` | unknown | — |
| WP-2GTASUP | red | —% / —h | 未知 | 950 | 缺 | `WP-2GTASUP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-34ART | red | —% / —h | 未知 | 1188 | 缺 | `WP-34ART` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-35DSHB | red | —% / —h | 2300 | 334 | 缺 | `WP-35DSHB` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-35MRD | red | —% / —h | 未知 | 2175 | 缺 | `WP-35MRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-39GMRD | red | —% / —h | 12500 | 2537 | 缺 | `WP-39GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-3CAASUP | red | —% / —h | 未知 | 622 | 缺 | `WP-3CAASUP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-47GTD | red | —% / —h | 未知 | 1895 | 缺 | `WP-47GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-57GMRD | red | —% / —h | 12500 | 2537 | 缺 | `WP-57GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-6GMRD | red | —% / —h | 未知 | 2175 | 缺 | `WP-6GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-6OMSB | red | —% / —h | 未知 | 687 | 缺 | `WP-6OMSB` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-79GTD | red | —% / —h | 11000 | 2078 | 缺 | `WP-79GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-7GTD | red | —% / —h | 11000 | 1958 | 缺 | `WP-7GTD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-8GA | red | —% / —h | 15000 | 1149 | 缺 | `WP-8GA` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-94GMRD | red | —% / —h | 未知 | 2061 | 缺 | `WP-94GMRD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-9TD | red | —% / —h | 11500 | 1880 | 缺 | `WP-9TD` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-AIR-CAP | red | —% / —h | 未知 | 316 | 缺 | `WP-AIR-CAP` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-AIR-CAS | red | —% / —h | 未知 | 187 | 缺 | `WP-AIR-CAS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-AIR-PVO | red | —% / —h | 未知 | 0 | 有 | `WP-AIR-PVO` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-AIR-SPEC | red | —% / —h | 未知 | 86 | 缺 | `WP-AIR-SPEC` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |
| WP-SOVTRANS | red | —% / —h | 未知 | 38 | 缺 | `WP-SOVTRANS` | not-required | 未纳入动员计划；旧账整备率仅作调查线索，缺编不自动触发动员 |

## 四、启用与待裁清单

- 正式启用：仅 `approval=approved` 且剧本明确启动的计划。当前启用 NATO-5PD 剧本样本。
- 待裁项：WP-19MSD 等缺目标或史料未核建制保持 `pending`，引擎读取时跳过，不把待裁值作为正式参数；需要 GM 裁定目标、启动时刻和历史口径后再提升为 approved。
- 资格规则案例：缺编未列入计划的 WP-3A（旧账 88%，无动员计划）保持原余额；高充实率但已纳入且未完成的合成 95% 计划仍可继续动员，90% 仅作调查线索。
