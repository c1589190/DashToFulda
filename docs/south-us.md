# 南德美军第7军 · 1980 年 8 月剧本底表

[南德美军数据](../assets/scenario/south-us.json)新增三张驻德兵牌，共 35,500 人、32 个下属条目。**所有员额、装备件数、分配权重、地图半径均为剧本估算**，未得到 1980 年 8 月点验表。城镇中心是司令部驻地的近似代表点。下属驻地可能分散，地图上的母牌不表示所有分队已在同一处集结。

|母牌|驻地|估算人数|半径 km|纳入范围|
|---|---|---:|---:|---|
|NATO-US7CSUP|斯图加特|14,500|20|仅军部与直属支援群|
|NATO-US1AD|安斯巴赫|16,500|30|第1装甲师三个旅与师属部队|
|NATO-US1IDF|格平根|4,500|15|第1步兵师驻德前进部队，按旅级计|

## 编制依据与取舍

1. 第7军军部用斯图加特代表。[驻欧美军回忆录](https://www.usarmygermany.com/Units/HqUSAREUR/Extract%20on%20USAREUR%20-%20Basil%20Hobar.pdf)记载驻德两军背景，[第2支援司令部驻地表](https://usarmygermany.com/units/SUPCOM%20Units/USAREUR_2ndSUPCOM.htm)列出第7军支援单位。[驻德重炮营汇编](https://9yardhangars.com/m110-howitzer/us-germany.html)支持第17、第72、第210炮兵群的建制线索。每群暂用两个12炮营的常规重炮等值，合计72门。群、旅换称日期和各部实际强度待核。航空、工兵、通信、情报、宪兵与军支援按职能汇总。参照项目 `NATO-VCORPS` 的装备类型，增加独立后勤保障分队。第2支援司令部（2nd COSCOM）在本表分成运输补给、维修医疗两个互斥部分。未重复计入任何师、前进旅、第2装甲骑兵团或其他战区级兵牌。
2. [驻欧美军1980年春季电话名录转载](https://usarmygermany.com/Units/1st%20Armd%20Div/USAREUR_1st%20Armd%20Div%201.htm)列明第1旅下辖 1-6、1-13、1-51 步兵营和 1-37 装甲营，第2旅辖 1-46 步兵营和 1-35、2-37、2-81 装甲营，第3旅辖 1-52、1-54 步兵营和 3-35 装甲营。共五个装甲营、六个机步营。按每坦克营54辆和师骑兵中队27辆估算为297辆，M60各型在目录内合并为 `m60-tank`，未细分 1-37 营的 M60A2。其余装备以项目 `NATO-3AD` 为参照，按兵种修订。参见[安斯巴赫师部](https://usarmygermany.com/Communities/Ansbach/Partials_Hindenburg%20Ksn%201982.htm)和[第501航空营](https://usarmygermany.com/Units/Army%20Aviation/USAREUR_Ansbach.htm)。
3. 第1步兵师前进部队采用[格平根前进部队驻地表](https://usarmygermany.com/Units/1st%20Inf%20Div/USAREUR_1st%20Inf%20DivFwd.htm)，对照[1980年1-26步兵营照片](https://usarmygermany.com/units/1st%20Inf%20Div/Partials_1st%20Bn%2026th%20Inf%20b.htm)和[师史](https://www.fdmuseum.org/about-the-1st-infantry-division/)。采用两个机步营、两个坦克营、一个炮兵营与支援分队的近年编制估算。第4营沿用早期 4-73 番号，改称日期待核。两坦克营各54辆。未纳入莱利堡本部及其余两旅，也不从返德者库存重复领取装备。

## 已有兵牌与核验

第3机械化步兵师 `NATO-3ID` 与第2装甲骑兵团 `NATO-2ACR` 应直接转隶，保留原ID与编制树。若统一采用城镇中心，第3师建议维尔茨堡（49.7944, 9.9294），第2团建议纽伦堡（49.4521, 11.0767）。依据为[第3师驻德沿革](https://usarmygermany.com/Units/7th%20Army/Org%20Charts_Divisions%201.htm)、[第2团驻地史](https://www.usarmygermany.com/Units/ArmoredCav/USAREUR_2ndACR.htm?vm=r)及[1980年驻德参演部队表](https://ncyclopedia.thefreedictionary.com/Exercise+Reforger)。原牌31,320与14,760人仍是旧剧本额，未据此扩大本批编制。

三张牌的 `children.weight` 各自合计等于母牌人数。每项子装备计入母牌总数，建树时只发放一遍。三个母牌中无另增的场外增援、动员或仓库受领计划。
