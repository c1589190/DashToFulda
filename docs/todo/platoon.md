<a id="todo-050"></a>
# TODO-050 按编制、训练与装备查看部队六维战力

**[R2 六维战力核心已通过合成回归](../../openspec/changes/derive-formation-combat-power/tasks.md)，尚未接入正式 R2 结算和工作台。** 下文保留原字段草图与试推算例；当前组件字段以[合成规则资源](../../tests/fixtures/combat-power.json)和[编制样例](../formation-sample.md#r2-合成战力定义)为准。装备按用途模板、型号权重、独立覆盖配置；训练默认新兵、正规、精锐、王牌四档，补员按人数加权，战斗与换装不自动升级。参数可由剧本调整。

[待办索引](../../TODO.md) · [现行 R1 判定表](../combat/rules.md) · [持续状态](adjudication.md#todo-048) · [机动接敌](adjudication.md#todo-049) · [动态战果表](combat-resolution.md#todo-051)

- **实际问题**：指挥者需要从人员和型号清单判断部队强弱，换装、战损、分遣后难以直接比较变化。
- **功能缺陷**：单一战力和累计损失率无法区分相同规模下的能力差异；仅有平均护甲也无法表示混编目标。
- **预期修复方式**：按用途提供默认模板，允许单个型号覆盖六维、护甲与穿甲。以可调游戏权重体现差异，不强制填写技术代际。人员训练与装备独立，按实际部署余额生成摘要。
- **预期修复效果**：制作者可预览调参影响；指挥者和 AI 能查看获授权部队的当前与满编能力、主要损失来源，并按需展开明细。独立部署、归建和战损不重复记账。

用[合成第3装甲师编制](../../assets/orbat/us-3ad-synthetic/formation.json)中的第1旅 → 第1机步营 → A机步连 → 第1机步排演示。人数和装备取自样例，不是历史实数。排可以只贡献能力，不必独立部署；有更细下属时仍按各节点直属数量计算。

## 1. 编制节点：制作者填写什么

以下保留原节点字段及估算依据，增加可选的 `training`。已有 `template_id` 是编制模板引用，不是装备战力模板。

```json
{
  "id": "us-3ad-1bde-3bn-a-2",
  "parent_id": "us-3ad-1bde-3bn-a",
  "name": "第1机步排",
  "side": "blue",
  "country": "USA",
  "system": "us-army",
  "echelon": "platoon",
  "branch": "mechanizedInfantry",
  "type": "mechanizedInfantry",
  "template_id": "us-mech-company",
  "direct": {
    "personnel": { "status": "estimated", "value": 32, "basis": "合成验收模板估算（非历史实数）" },
    "equipment": {
      "m2-ifv": { "status": "estimated", "value": 4, "basis": "合成验收模板估算（非历史实数）" },
      "dragon-missile": { "status": "estimated", "value": 2, "basis": "合成验收模板估算（非历史实数）" }
    }
  },
  "training": { "level": 2, "progress": 72 },
  "metadata": { "templateNodeId": "mech-company-p1" },
  "source": {
    "kind": "synthetic",
    "note": "合成验收样例：按 1980 年代美军装甲师组织风格估算，不代表真实第 3 装甲师战斗序列或历史实数。"
  }
}
```

- `direct` 只记直属实编，标准编制取 `ideal`。估算、缺报、歧义沿用[数量状态](../formation-sample.md#数量状态)，未知不补零。
- `level` 为训练等级，`progress` 为级内进度（整数 0–99），不是该类人员占比。建议整组继承最近的编制上级设定，再查剧本默认；缺依据时提示待定。不能根据装备型号推断人员训练，也不逐人记录熟练度。
- 试推取 `训练乘数 = level + progress / 100`。1-35% 得 1.35，2-72% 得 2.72。训练只作用于本级直属贡献一次，不改变穿甲、护甲、人数、运力或物资。父节点不再给下属乘一遍。旧档未启用本设计时沿用原规则。

## 2. 共享定义：人员和装备分别贡献什么

装备按[目录](../../assets/orbat/equipment-catalog.json)稳定 ID 查表。下列是拟增加的规则字段，不复制进每个排。人员模板中普通个人武器已包含在步兵贡献内。示例将 `dragon-missile` 的两件按两个可用武器组计算，正式采用前须核实目录计量单位，不能把弹药数当作武器组数。

```json
{
  "equipment": {
    "m2-ifv": {
      "combatRole": "ifv", "crew": 3, "capacity": 6,
      "combat": { "antiArmor": 6, "infantry": 5, "fireSupport": 0, "airDefense": 0, "breakthrough": 6, "defense": 3 },
      "protection": { "armor": 3 }, "penetration": { "armor": 7.5 }
    },
    "dragon-missile": {
      "combatRole": "infantryAT",
      "combat": { "antiArmor": 7, "infantry": 0, "fireSupport": 0, "airDefense": 0, "breakthrough": 0, "defense": 2 },
      "penetration": { "armor": 8 }
    }
  },
  "personnel": {
    "mechanizedInfantry": {
      "personnelPerUnit": 10,
      "combat": { "antiArmor": 0, "infantry": 5, "fireSupport": 0, "airDefense": 0, "breakthrough": 2, "defense": 4 }
    }
  }
}
```

先核实际可用量和乘员。4 辆车需 12 人，余 20 人计作 2 个十人单位，可用载员位 24。武器组由已有人员操作，不增加人数。人员短缺时不能同时按全部车辆和全部人员满额投入。

| 来源 | 反装甲 | 步战 | 火力支援 | 防空 | 突破 | 防御 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 辆 M2 | 24 | 20 | 0 | 0 | 24 | 12 |
| 2 组 Dragon | 14 | 0 | 0 | 0 | 0 | 4 |
| 20 名步兵 | 0 | 10 | 0 | 0 | 4 | 8 |
| 基础合计 | 38 | 30 | 0 | 0 | 28 | 24 |
| 训练后 ×2.72 | 103.36 | 81.60 | 0 | 0 | 76.16 | 65.28 |

## 3. 派生视图：玩家、AI 和结算读取什么

```json
{
  "formationId": "us-3ad-1bde-3bn-a-2",
  "name": "第1机步排",
  "strength": { "personnel": 32, "crew": 12, "dismounted": 20, "equipment": { "m2-ifv": 4, "dragon-missile": 2 } },
  "training": { "level": 2, "progress": 72, "multiplier": 2.72 },
  "basePower": { "antiArmor": 38, "infantry": 30, "fireSupport": 0, "airDefense": 0, "breakthrough": 28, "defense": 24 },
  "trainedPower": { "antiArmor": 103.36, "infantry": 81.6, "fireSupport": 0, "airDefense": 0, "breakthrough": 76.16, "defense": 65.28 },
  "armorGroups": [ { "equipmentId": "m2-ifv", "armor": 3, "quantity": 4 } ],
  "penetrationGroups": [
    { "equipmentId": "m2-ifv", "penetration": 7.5, "power": 65.28 },
    { "equipmentId": "dragon-missile", "penetration": 8, "power": 38.08 }
  ],
  "mobility": { "transportCapacity": 24, "passengers": 20, "transportShortage": 0 },
  "readiness": { "personnelRatio": 1, "equipmentRatio": 1, "organization": 80, "reserveHours": 72, "isolated": false }
}
```

- 持续状态由实际部署实体维护。随母部队行动的排只引用其组织度、补给、孤立状态，不另开一份消耗账。战力视图按需计算，不能反写为第二份库存。
- 反装甲输出按穿甲分组，防护按装备分组。只有确定对手和实际暴露量后才计算金盾，不能把全排平均护甲或固定减伤写入编制。训练后的六维也不含地形、对手或任务修正。
- 有明确下属损失时用剩余量重算。若只知师级聚合损失，在对应部署范围扣一次，不虚构某排受损。各型号战斗贡献与 R1 累计损失用的 `equipmentWeights` 分开。

## 4. 汇总核对（候选验收案例）

按[部署样例](../../assets/orbat/us-3ad-synthetic/deployments.json)统计同型排，假定全为 2-72%、无战损。下表只列这些排的贡献，不是上级全部战力。火力支援、防空两列均为零。

| 统计范围 | 排数 | 反装甲 | 步战 | 突破 | 防御 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A 连下属机步排 | 3 | 310.08 | 244.80 | 228.48 | 195.84 |
| 第1机步营下属机步排 | 9 | 930.24 | 734.40 | 685.44 | 587.52 |
| 师主力实际部署 | 18 | 1860.48 | 1468.80 | 1370.88 | 1175.04 |
| 独立部署第2旅 | 9 | 930.24 | 734.40 | 685.44 | 587.52 |
| 全师永久编制 | 27 | 2790.72 | 2203.20 | 2056.32 | 1762.56 |

混合训练时先逐节点算再求和。例如三个排乘数分别为 2.72、2.35、1.35，反装甲合计为 `38 × (2.72 + 2.35 + 1.35) = 243.96`。

损失复算：若明确本排剩 26 人、3 辆 M2、1 组 Dragon，9 名乘员、17 名步兵；训练不变时六维为 `(68, 63.92, 0, 0, 58.208, 48.416)`。只在展示时舍入；后续交战读取新余额，不能再按同笔损失整体打折。

## 5. 与时间线、兵牌和存档配合

- 详情按时间线节点、实际部署及可见范围取数。区分时间线节点 ID、编制节点 ID 和部署 ID；同一 H+20 可以有多个版本。先按完整编制解析继承训练，再裁剪显示子树，避免单独打开某个排时丢失上级设定。地图聚合数字只用于导航，不参与战力相加。
- 对同刻更正、分遣归建和换装，分别展示原节点与新节点的基础能力、临时状态和差异原因。复用更正单，不直接编辑派生战力。仅知聚合损失且下属训练不同，若无法唯一确定剩余贡献，显示未分配及受影响维度，影响裁判时暂停核对，不能假定全损在最低或最高训练组。
- [部分保留结果](combat-resolution.md#replay)时，按事件顺序将保留与重算的损失各记一次，再用当前可用余额派生六维。例：介入时有 4 辆，保留前一场损失 1 辆，后一场重算最多可用 3 辆。不能同时扣原损失、复制旧余额或沿用旧六维缓存。
- 装备性能和训练模板按战局锁定版本与内容摘要，不以当前工作台的装备表重算旧节点。静态定义可共享，实际余额与状态随分支变化。新资源要覆盖[存档检查、迁移与交接](../campaign-care.md)，缺版本时明确标记无法重算。席位摘要和公开编制分开授权。

## 6. 实施后再修改的文档

- [编制样例](../formation-sample.md)、[编制接入](../orbat-integration.md)：补充正式字段、可选默认、估算标识、旧档兼容及排到师的核对算例。
- [判定表](../combat/rules.md)、[战斗验收](../combat/acceptance.md)：说明新旧战力口径如何选择，复核混合训练、分遣归建、人员不足和未分配战损。
- [工作台手册](../operations.md)：仅在功能可用后补充权重编辑、战力对比、信息权限及调参版本的操作说明。
