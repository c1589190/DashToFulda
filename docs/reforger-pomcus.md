# 返德者 POMCUS 预置仓库与分批换装实施说明

本文件记录 `add-reforger-pomcus` 的实现接口、版本化数据与人工复核基线。运行数据位于 `assets/scenario/reforger.json`（`planVersion: reforger-1980-v1`），加载入口为 `src/scenario/loader.ts` 的显式 `files.reforger` 声明；未声明该文件或旧存档继续使用原 `reinforcement-entry` 逻辑。

## 一、历史站点与代理权重

八处站点来自 `research.md` 引用的 USAREUR 史料汇编（CEBE/CEBW 1980 与第 3 连附注），地名匹配底图城镇中心，全部标记为近似落图与剧本估计。库房数仅作容量代理：已知 12/14/10 取实际值，空缺暂取已知中位数 12，权重合计 96。

|站点 ID|城镇 / 历史站名|区域|坐标（近似）|库房数|权重/依据|底图可选取|
|---|---|---|---:|---:|---|---|
|`depot-mannheim-spinelli`|Mannheim · Spinelli Barracks|东 1|49.5060, 8.4930|12|12 / documented|是|
|`depot-ettlingen-gerszewski`|Ettlingen · Gerszewski Barracks（表中归 Karlsruhe）|东 3|48.9406, 8.4079|12|12 / median-proxy|是|
|`depot-karlsruhe-neureut`|Karlsruhe · Neureut Kaserne|东 3|49.0506, 8.3869|12|12 / median-proxy|是|
|`depot-germersheim`|Germersheim · Germersheim Army Depot|东 4|49.2233, 8.3744|12|12 / median-proxy|是|
|`depot-pirmasens-husterhoeh`|Pirmasens · Husterhöh Kaserne|西 5|49.2007, 7.6071|14|14 / documented|是|
|`depot-miesau`|Miesau · Miesau Army Depot|西 6|49.3906, 7.4372|10|10 / documented|是|
|`depot-nahbollenbach`|Idar-Oberstein · Nahbollenbach Army Depot|西 7|49.7333, 7.3167|12|12 / median-proxy|是|
|`depot-kaiserslautern-rhein-ordnance`|Kaiserslautern · Rhein Ordnance Barracks|西 8|49.4432, 7.7660|12|12 / median-proxy|是|

## 二、编成、分组与初始库存

- 默认单池：八站共享一个受领组 `us-reforger-1980`，覆盖七支返德地面部队，避免虚构某站专供某师。第七支 `NATO-US1ID` 是美军第1步兵师本土余部，已扣除驻德第3旅 `NATO-US1IDF`；其剧本估算详见 [南德后续增援说明](south-1id.md)。
- 每型号按全组目标合计 `Q` 初始化 `floor(1.2 × Q)` 件（定点 `coverageBasisPoints=12000`），按站点权重用最大余数法、稳定 ID 破同分分配到各站。
- 四类渠道：`carried` 人员随身轻武器保留在编制树；`prepositioned` 重装备从旧直属库存移出建库；`airlift` 航空等另运项在途，按 `airliftDeliveryHour` 一次交付；`target` 每项只归入一个渠道。
- 第 4 师旧发放表（`NATO-4ID`）的 25 个型号全部显式分类；其余五支以 `assets/legacy/units/NATO-*/formation.json` 直属装备移出量核对预置/另运，人员原账不变，期初损失为零。

### 受领单位时间表（H+ 小时）

|单位|人员到达|换装截止|集结完成|可行动时刻|接收地|
|---|---:|---:|---:|---:|---|
|NATO-4ID|48|72|96|96|50.110, 8.682|
|NATO-US3CSUP|48|84|96|96|51.844, 6.859|
|NATO-US3ACR|72|144|156|156|51.944, 7.168|
|NATO-US212FA|96|168|192|192|52.279, 7.439|
|NATO-US1CD|120|216|240|240|52.430, 7.068|
|NATO-US5MD|168|288|312|312|52.692, 7.292|
|NATO-US1ID（剧本估算）|96|168|192|192|49.4875, 8.466|

### 六支部队直属装备通道对照表

|单位|型号|旧直属/旧表目标|随身 carried|预置 prepositioned|另运 airlift|唯一目标|
|---|---|---:|---:|---:|---:|---:|
|NATO-4ID|ah-1|30|0|0|30|30|
|NATO-4ID|ammo-truck|72|0|72|0|72|
|NATO-4ID|avlb-bridge|12|0|12|0|12|
|NATO-4ID|chaparral-sam|24|0|24|0|24|
|NATO-4ID|dragon-missile|250|0|250|0|250|
|NATO-4ID|engineer-truck|36|0|36|0|36|
|NATO-4ID|fuel-tanker|96|0|96|0|96|
|NATO-4ID|legacy-12696dcc85|60|0|60|0|60|
|NATO-4ID|light-utility|300|0|300|0|300|
|NATO-4ID|m106-mortar|36|0|36|0|36|
|NATO-4ID|m109-155mm|54|0|54|0|54|
|NATO-4ID|m110-203mm|12|0|12|0|12|
|NATO-4ID|m113-ambulance|48|0|48|0|48|
|NATO-4ID|m113-apc|480|0|480|0|480|
|NATO-4ID|m125-mortar|45|0|45|0|45|
|NATO-4ID|m163-vulcan|24|0|24|0|24|
|NATO-4ID|m203|405|405|0|0|405|
|NATO-4ID|m35-truck|720|0|720|0|720|
|NATO-4ID|m548-cargo|54|0|54|0|54|
|NATO-4ID|m577-command|60|0|60|0|60|
|NATO-4ID|m60-tank|260|0|260|0|260|
|NATO-4ID|m88-recovery|48|0|48|0|48|
|NATO-4ID|oh-58|60|0|0|60|60|
|NATO-4ID|redeye-manpads|36|36|0|0|36|
|NATO-4ID|tow-b7384248|140|0|140|0|140|
|NATO-US3CSUP|ammo-truck|60|0|60|0|60|
|NATO-US3CSUP|engineer-truck|36|0|36|0|36|
|NATO-US3CSUP|fuel-tanker|72|0|72|0|72|
|NATO-US3CSUP|m113-ambulance|24|0|24|0|24|
|NATO-US3CSUP|m151|246|0|246|0|246|
|NATO-US3CSUP|m35-truck|546|0|546|0|546|
|NATO-US3CSUP|m52|48|0|48|0|48|
|NATO-US3CSUP|m88-recovery|36|0|36|0|36|
|NATO-US3CSUP|signal-truck|72|0|72|0|72|
|NATO-US3ACR|ah-1|4|0|0|4|4|
|NATO-US3ACR|ammo-truck|30|0|30|0|30|
|NATO-US3ACR|avlb-bridge|4|0|4|0|4|
|NATO-US3ACR|dragon-missile|99|0|99|0|99|
|NATO-US3ACR|engineer-truck|12|0|12|0|12|
|NATO-US3ACR|fuel-tanker|36|0|36|0|36|
|NATO-US3ACR|m106-mortar|9|0|9|0|9|
|NATO-US3ACR|m109-howitzer|18|0|18|0|18|
|NATO-US3ACR|m113-ambulance|12|0|12|0|12|
|NATO-US3ACR|m113-apc|200|0|200|0|200|
|NATO-US3ACR|m125-mortar|9|0|9|0|9|
|NATO-US3ACR|m151|96|0|96|0|96|
|NATO-US3ACR|m35-truck|216|0|216|0|216|
|NATO-US3ACR|m548-cargo|18|0|18|0|18|
|NATO-US3ACR|m577-command|18|0|18|0|18|
|NATO-US3ACR|m60-tank|123|0|123|0|123|
|NATO-US3ACR|m88-recovery|18|0|18|0|18|
|NATO-US3ACR|oh-58|6|0|0|6|6|
|NATO-US3ACR|redeye-manpads|12|12|0|0|12|
|NATO-US3ACR|signal-truck|18|0|18|0|18|
|NATO-US3ACR|tow-missile|60|0|60|0|60|
|NATO-US3ACR|uh-1|2|0|0|2|2|
|NATO-US212FA|ammo-truck|36|0|36|0|36|
|NATO-US212FA|fuel-tanker|12|0|12|0|12|
|NATO-US212FA|m109-howitzer|18|0|18|0|18|
|NATO-US212FA|m110|24|0|24|0|24|
|NATO-US212FA|m113-ambulance|8|0|8|0|8|
|NATO-US212FA|m151|48|0|48|0|48|
|NATO-US212FA|m35-truck|120|0|120|0|120|
|NATO-US212FA|m548-cargo|42|0|42|0|42|
|NATO-US212FA|m577-command|14|0|14|0|14|
|NATO-US212FA|m88-recovery|6|0|6|0|6|
|NATO-US212FA|signal-truck|18|0|18|0|18|
|NATO-US1CD|ah-1|12|0|0|12|12|
|NATO-US1CD|avlb-bridge|12|0|12|0|12|
|NATO-US1CD|dragon-missile|108|0|108|0|108|
|NATO-US1CD|m106-mortar|40|0|40|0|40|
|NATO-US1CD|m109-howitzer|54|0|54|0|54|
|NATO-US1CD|m110|12|0|12|0|12|
|NATO-US1CD|m113-apc|364|0|364|0|364|
|NATO-US1CD|m113-recce|30|0|30|0|30|
|NATO-US1CD|m125-mortar|36|0|36|0|36|
|NATO-US1CD|m151|288|0|288|0|288|
|NATO-US1CD|m163-vulcan|24|0|24|0|24|
|NATO-US1CD|m35-truck|648|0|648|0|648|
|NATO-US1CD|m35-van|54|0|54|0|54|
|NATO-US1CD|m48|24|0|24|0|24|
|NATO-US1CD|m49|108|0|108|0|108|
|NATO-US1CD|m54|90|0|90|0|90|
|NATO-US1CD|m548-cargo|54|0|54|0|54|
|NATO-US1CD|m577-command|54|0|54|0|54|
|NATO-US1CD|m60-tank|324|0|324|0|324|
|NATO-US1CD|m725|36|0|36|0|36|
|NATO-US1CD|m817|36|0|36|0|36|
|NATO-US1CD|m818|36|0|36|0|36|
|NATO-US1CD|m88-recovery|54|0|54|0|54|
|NATO-US1CD|oh-58|18|0|0|18|18|
|NATO-US1CD|redeye-manpads|36|36|0|0|36|
|NATO-US1CD|tow-missile|112|0|112|0|112|
|NATO-US1CD|uh-1|6|0|0|6|6|
|NATO-US5MD|ah-1|12|0|0|12|12|
|NATO-US5MD|avlb-bridge|12|0|12|0|12|
|NATO-US5MD|dragon-missile|162|0|162|0|162|
|NATO-US5MD|m106-mortar|40|0|40|0|40|
|NATO-US5MD|m109-howitzer|54|0|54|0|54|
|NATO-US5MD|m110|12|0|12|0|12|
|NATO-US5MD|m113-apc|486|0|486|0|486|
|NATO-US5MD|m113-recce|30|0|30|0|30|
|NATO-US5MD|m125-mortar|54|0|54|0|54|
|NATO-US5MD|m151|288|0|288|0|288|
|NATO-US5MD|m163-vulcan|24|0|24|0|24|
|NATO-US5MD|m35-truck|648|0|648|0|648|
|NATO-US5MD|m35-van|54|0|54|0|54|
|NATO-US5MD|m48|24|0|24|0|24|
|NATO-US5MD|m49|108|0|108|0|108|
|NATO-US5MD|m54|90|0|90|0|90|
|NATO-US5MD|m548-cargo|54|0|54|0|54|
|NATO-US5MD|m577-command|54|0|54|0|54|
|NATO-US5MD|m60-tank|216|0|216|0|216|
|NATO-US5MD|m725|36|0|36|0|36|
|NATO-US5MD|m817|36|0|36|0|36|
|NATO-US5MD|m818|36|0|36|0|36|
|NATO-US5MD|m88-recovery|54|0|54|0|54|
|NATO-US5MD|oh-58|18|0|0|18|18|
|NATO-US5MD|redeye-manpads|36|36|0|0|36|
|NATO-US5MD|tow-missile|148|0|148|0|148|
|NATO-US5MD|uh-1|6|0|0|6|6|

## 三、规则与接口

- `src/reforger/`：`plan.ts`/`normalize.ts` 计划校验与唯一渠道转换；`quota.ts` 目标比例额度与最大余数分摊；`segments.ts` 发放段与外部扣库后重排；`runtime.ts` 按秒回放到达、换装、集结、另运交付与同刻事件；`events.ts` 仓库损毁/盟军提领/空袭仓库裁定；`guards.ts` 换装/集结/动员门槛；`projection.ts` 分方授权投影。
- 分配额度：`sum A_i = min(Q, S + ΣI_i)`，`I_i ≤ A_i ≤ T_i`；低于目标同比份额的已发下限先固定，再对剩余单位重算，尾差按小数降序、ID 升序。每次外部扣库先结清此前发放段，再以当前已发为新起点在余下工时内重排；未到者从到达起算；到截止时刻缺装也结束换装。
- `depotDamage`（事件 `type`）：共享 `eventId`、`sourceRef`、`side`、`depotId`、`effectiveHour`/`effectiveSecond`、`rulingRef`/`rulingVersion`、`damageRateBps`（0..10000）。按各型号现存乘基点取整，分数余量逐库逐型号跨次保留，零库存清残差；同一 `eventId` 跨轮幂等，同一来源重复引用拒绝。
- `alliedDraw`（事件 `type`）：共享 `eventId`、`orderRef`（授权令/事项编号）、`side`、`depotId`、`receivingNodeId`、`model`、`quantity`、`effectiveHour`。同刻先损毁后提领；缺授权/白名单/余量返回 `NEEDS_RULING`，整笔拒绝、无部分转账。
- 空袭目标 `targetKind: "depot"`（`targetId` 为站点 ID）复用 3C 授权、份额核销、拦截与取消规则；全毁可用 `damage.status: "destroyed"`，部分损毁用 `damage.damageRateBps`。完全拦截、取消、未命中不生成仓库损毁。导弹由 `depotDamage` 引用受限裁定记录（`rulingRef`），不得借空袭份额重复记账。
- 换装期只允许接装与被动损失；命令/调拨/拆分/部署/移动/交战/支援与裁判直填移动均查库存归属节点门槛。换装结束后才允许动员；有已核定必需动员计划时，行动许可取集结与动员完成的较晚者。
- 快照保存计划版本/摘要、站点余额与残差、发放段、累计已发、阶段与去重引用；计划目录超过 16 KiB 外置到 `resources/reforger-plans/<digest>.json`。逐轮历史 `r1.reforger` 保存到达、事件前后值/转账双方/时刻、发放明细与阶段；计划版本、状态与 `r1.reforger` 进入签署摘要，旧签署随改判失效。

## 四、估值与待复核清单

- 历史证据：站点/库房数来自 USAREUR 1980 史料；领装 24 小时营级量级来自单站检查员回忆（中等可信）。
- 剧本估计（低置信度）：八站共享、120% 超编储备、缺值权重 12、每支具体批次/站点分工、1980 年逐型号库存；五库两师为可选架空回归样例。
- 时间表沿用 `docs/reinforcement-history.md` 原剧本人员到达与可入场时刻；中间换装/集结时刻为解释性参数。
- 航空另运按 `airliftDeliveryHour` 一次交付；卡车型号按预置重装处理。若后续史料核定需调整，可替换 `assets/scenario/reforger.json` 的站点/组/覆盖率/分类并保留版本号。


## 五、复现与校验

```bash
npm run build
node --test dist/tests/reforger-*.test.js dist/tests/scenario/reinforcement-entry.test.js
npm test
openspec validate add-reforger-pomcus --strict
git diff --check
```

- 五库两师、换装中受袭、空库、超储与多型号守恒样例：`tests/reforger-depot.test.ts`。
- 返德者到达/换装/动员门槛与指令、调拨、拆分、移动拦截：`tests/reforger-guards.test.ts`。
- 袭仓、导弹裁定、盟军提领原子性、同刻优先级与去重：`tests/reforger-events.test.ts`。
- 快照外置、逐轮历史、改判失签、跨进程续推与重复提交：`tests/reforger-persistence.test.ts`。
- 白名单日志、失败标志、敏感字段与轮转：`tests/reforger-logging.test.ts`。
- 分方投影/简报/战报权限与敌方可见性：`tests/reforger-visibility.test.ts`。
- 正式 1980 剧本 H+312 七支逐项时间、库存与 17 项旧增援：`tests/integration/reforger-acceptance.test.ts`、`tests/scenario/reinforcement-entry.test.ts`。
