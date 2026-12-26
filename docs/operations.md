# 启动与工作台手册

[快速开始](../README.md) · [主持人与席位工作流](decision-runtime-notes.md) · [开发指南](../AGENTS.md)

## 开局、存档与配置

在仓库根目录运行 `npm ci`。`play`、`play:mob1980` 和 `mcp` 默认使用 [config/central.json](../config/central.json)，`demo` 与 `viewer` 保留 [config/startup.json](../config/startup.json)。旧八席存档可指定 `DASHTOFULDA_CONFIG=config/startup.json` 读取，路径相对工作目录。命令行选项优先。使用同一战局的进程要指向同一存档；同一时刻只安排一个入口写盘。

| 配置项 | 用途 |
| --- | --- |
| `assetsDir` | 资源根目录，包含 `scenario/scenario.json`，地图另需 `terrain/` 等数据 |
| `saveDir` | `play` 和 MCP 默认共用的正式存档 `.runtime/central/game/` |
| `preview` | `npm run play:mob1980` 使用独立试验目录和端口 4184 |
| `play`、`viewer` | 主持默认 `127.0.0.1:4183`，演示复盘默认 `127.0.0.1:4173`，并行运行时选择不同端口 |
| `viewer.saveDir` | 只读复盘默认打开 `.runtime/demo/official/` |
| `mcp` | 共享服务默认使用 `127.0.0.1:8775`，可通过 `--save` 或 `DASHTOFULDA_SAVE` 指定存档 |
| `logDir` | 中央战区 `.runtime/central/logs/`，演示 `.runtime/logs/`，程序、MCP、演示分别写入 `campaign.log`、`mcp.log`、`demo.log` 和 `demo-continue.log` |
| `combatRules` | 新局规则选择与清单；随开局锁定，改参数请另开存档 |

运行 `npm run play`，通过本机地址打开工作台。首次启动自动初始化主持工作区，指挥所、席间通信、命令审阅与时间线均可直接打开。若希望外部客户端也能以主持人身份连接，请在首次初始化前设置 `DASHTOFULDA_HOST_TOKEN` 并妥善保存。

在另一个终端运行 `npm run mcp` 即可接入已初始化的战局。HTTP 客户端以参与者的 Bearer 凭据认证。使用 stdio 时先 `npm run build`，再让客户端以 `DASHTOFULDA_TOKEN` 为连接凭据启动 `node dist/src/mcp/serve.js --stdio`。诊断信息与标准输出分开。模型配置和并发检查见 [LLM 配置](llm-config.md)；`npm run llm:check` 可离线检查生效配置。

### 独立试推地面战斗面

V3 在局部交叠处画双方中点线，完全包含时保留整圈，并支持跨节点续战。首次试推在仓库根目录执行以下命令（Bash）。生成器会覆盖 `config/central-fronts-v3.json`，自定参数请另存配置。首次启动前确认 `.runtime/central-fronts-v3/game` 尚未使用；已有目录按原档续推。

```bash
npm run build
node scripts/build-central.mjs --ground-fronts-v3
DASHTOFULDA_CONFIG=config/central-fronts-v3.json npm run play
```

V3 主持入口为 `http://127.0.0.1:4223`。存档、预演和日志分别保存在 `.runtime/central-fronts-v3/` 下的 `game`、`preview`、`logs`。完全包含且实际交火时显示「白刃战」，双方实投人员及装备战损预算默认 ×3；可在开局前设置 `combatRules.rules.r2Campaign.groundFronts.meleeLossMultiplier`。不额外投骰，也不自动封锁退路。

仍在同一场交火的部队沿用首次战果，续段不弹新骰。四小时节点只结算新增有效交火的战损。发布后在主持工作台点「本节点战斗」，从同场各段核对接敌位置、有效时长、累计时长和新增系数。只读地图逐段展示交战和骰点，隐藏原令与主持专用的同场关联。开局前可以调整[试推时长表](combat/ground-fronts.md#v3-节点续战)。

旧中点线版继续使用 `node scripts/build-central.mjs --ground-fronts-v2`、`config/central-fronts-v2.json`、`.runtime/central-fronts-v2/` 和端口 `4203`；旧周长版继续使用 `--ground-fronts`、`config/central-fronts.json`、`.runtime/central-fronts/` 和端口 `4193`；默认 `config/central.json` 继续使用临时距离规则。旧线请用原配置恢复，不要将新配置指向旧局或待骰目录。

默认距离版与 V3 的新局按道路和地形耗时自动选择己方撤退枢纽；可在[席位原令](tactical-actions.md#r2-机动事项与选路合成试推)指定退点。沿用旧版未启用枢纽的中央战区时，请用原配置；若需恢复原生成器默认值，可执行 `node scripts/build-central.mjs --legacy-withdrawal --stdout > .runtime/central-legacy.json`，旧 V3 另加 `--ground-fronts-v3`。请先创建 `.runtime/` 并确保输出文件名未占用。用 `DASHTOFULDA_CONFIG=.runtime/central-legacy.json npm run play` 恢复；自定义规则须恢复对应原件。禁止在待骰、试算或已签署的存档上改规则。

选择积极接战并给出可通行路线。双方仅自卫、尚未识别或未能展开时不会自动掷骰。逐面提交 RD100；缺退路请在签署前核对对应群的撤退依据。参数、复算和限制见[地面覆盖试推](combat/ground-fronts.md)。

[交互待骰](combat/interactive-dice.md#等待判定时看战斗面)时，本机主持可点击时间线上的金色「试算时刻 · 待掷骰」核对战斗面并在窗口底部输入骰点，正式时间保持期初。发布后选择轮末节点，点击地图上的交叉剑或「本节点战斗」，同一地点有多条记录时再选一场。眼睛图标表示未交火的接触。

- 分面详情切换到**接战时刻**，暂时隐藏战斗图标和轮末兵牌。红蓝边界是双方战斗群的完整覆盖，金线是本次判定的战斗面；短边和点接触另有指示圈。
- 接战兵牌沿用地图席位配色、兵种符号和编制级别，下方直接标出单位名称。金色角标表示本面实投，无角标表示仅覆盖。密集处引线指回接战位置。点兵牌可在名单核对来源位置、分遣和实投人数；点「查看 H+… 单位档案」另查该发布节点的人员装备。图层中的「兵牌」可单独开关。
- 选「战斗面特写」放大当前段，「群界全貌」查看双方完整范围。点击右上角 **×** 关闭详情，恢复之前的视野与图标。旧规则记录沿用原有定位，不使用轮末半径推测历史战斗面。

### 端口占用与同局复用

`play` 与只读 `viewer` 启动时先绑定端口，成功后再初始化。交互终端遇到冲突可按提示选择，回车取消。脚本环境直接返回错误，无需等待输入。

- `npm run play -- --reuse`：核对本机实例标识、存档实际路径、战局号、工作区、剧本目录与读写模式，匹配时打印现有地址。用浏览器打开该地址。复盘可用 `npm run viewer -- --reuse --open`。
- `npm run play -- --alternate`：端口被其他服务占用时换到系统分配的可用端口。`--port 0` 直接请求随机端口。使用终端打印的实际地址；`--cancel` 取消冲突启动。
- `EADDRINUSE` 表示端口不能绑定；`CAMPAIGN_IN_USE` 表示该用户已启动同局写入工作台，换端口不能绕过；`INSTANCE_BUSY` 时先核对本机进程及用户目录 `.dashtofulda-instances` 登记情况。切换正式分支后如原登记的工作区不再匹配，请回到原窗口或先正常关闭原服务。登记只协调本机同用户启动器，不能替代跨机器或 MCP 写入协调。

### 另开一局

复制配置文件，先将副本中的 `saveDir` 改为新目录，再启动。若使用 MCP，给服务进程设置相同的 `DASHTOFULDA_CONFIG`。

```bash
mkdir -p .runtime
cp config/central.json .runtime/trial.json
# 编辑 .runtime/trial.json，指定新的 saveDir 后执行：
DASHTOFULDA_CONFIG=.runtime/trial.json npm run play
```

- `groundPowerBonusPct` 按阵营填写 0 至 100 的百分数，可含小数。`blue` 为北约，`red` 为华约，默认均为 0。填写 10 时，该方在 R1 地面交战的有效战力乘 1.10，攻防均适用。每场只乘一次，先算攻防比，再计近援。基础战力、空战和裁判指定的损失率保持原值。
- 新局保存加成；旧档缺省按零处理。剧本编号、版本或加成不匹配时，启动器保留原档并停止。更换剧本或试验加成时另选目录。正式档、试验档与剧本都应放在 `.runtime/demo/` 之外。
- 新局必须在 `combatRules` 中声明 `schemaVersion: 1`、`version`（非合成新局仅 `R2`）、`synthetic` 和 `rules`。传统和 R1 用于历史兼容或合成测试；旧档无清单时仍按原轮分流。可选 `components` 数组，每项填 `kind`、`version`、`visibility` 和 JSON 对象 `value`；主持私有内容用 `host`，剧本资源用 `scenario`。支持 `equipment`、`personnel`、`scene`、`intensity`、`budget`、`dice`、`tactic` 七类引用，内容和可见范围一并锁定。
- R1 裁判输入填写 `rulesVersion: "R1"`、开局 `rules` 同一份 JSON 和该对象的 `digestOf(rules)`。从仓库根目录先 `npm run build`，再以 `node --input-type=module -e 'import {readStartup} from "./dist/src/config/startup.js"; import {digestOf} from "./dist/src/storage/digest.js"; console.log(digestOf(readStartup().combatRules.rules))'` 计算当前配置的摘要（命令沿用 `DASHTOFULDA_CONFIG`）。摘要或版本不符时返回 `RULES_DIGEST_MISMATCH`，不改写旧局。
- R2 仅允许对标为合成的剧本使用独立目录及 `synthetic: true` 建档。缺少显式就绪配置的包返回 `RULES_NOT_READY`，不会改用 R1。发布和切线仅允许显式就绪、已审签的合成局。
- `current.json` 指向正式状态，`states/` 为快照，`history/` 按轮保存历史，`recon/` 保存侦察发布节点，`work/` 包含席位、回合、试算与通信。备份前先停止写入，保留完整战局目录及资源引用。交接前检查私令、凭据和阵营可见范围，避免打包整个 `.runtime/`。

## 两轮演示与复盘

[存档维护与交接](campaign-care.md) 提供只读检查、副本迁移、手动清理、交接与恢复命令。

`npm run demo` 使用合成裁判输入首次创建 `.runtime/demo/`，已存在时另建随机后缀目录，复盘请指定输出路径。`official/` 连续推进 H+0 → H+4 → H+8；`resume/` 从 H+4 由新进程续推。程序对比最终状态摘要和两轮历史摘要。复盘时可另选存档和端口：

```bash
npm run viewer -- --save .runtime/demo/official --port 4175 --open
```

复盘服务读取已发布节点。工作台供可信主持人本机使用，全图和席位视角用于主持复核。玩家通过各自授权的席位接口读取情报。参见[复盘验收](viewer-acceptance.md)。

### R2 合成局与战术工坊

中央战区已配置六维规则。要准备独立 R2 合成存档，剧本须标记为合成，`combatRules` 明确选 `R2` 并提供战力组件和完整 `dynamicGround`、`readiness`、`tactics` 配置。`rules.r2Campaign` 使用 `schemaVersion: 1`、`enabled: true`，填写场景、交火窗口秒数、近援折算、路段和各部署 `openingRoutes` 的合成通路图。新局锁定清单，修改配置须另建存档。在本机主持工作台打开「规则配置」，通过「批量调整六维模板」选择装备或人员模板，查看涉及的型号，修改六维后写入草案。型号权重和逐维覆盖保持不变。手改 JSON 后可点「从草案载入模板」。分别检查清单校验和当前剧本装备覆盖，核对摘要后导出。缺战力定义或数量未核实要另补资料，清单通过不保证实际部署可用。把导出的对象填入新启动配置的 `combatRules` 字段。预览和导出不会写入现有战局。缺少开局图、规则资源或已发布侦察时，按试算提示补齐。

在就绪的 R2 合成局打开「R2 席位原令」，用本席凭据读取可用部队，选目的地自动选路或指定起步路段，也可登记驻守。先登记版本，再确认，主持统一冻结。多段指定及批量事项走 HTTP/MCP：`seat_briefing` → `action_record` → `action_confirm`；已发布后用 `report_export` 读取或下载本席回执，下载前再次核对 `publishedDigest`。只读入口拒绝写入，换任或撤权后重新登录。主持另可发放经批准、绑定在任接收席位的精简交接包；公开交付只能由主持在 [care 的公开预览与确认流程](campaign-care.md#交接) 发放；合成 R2 简讯仅含指定已签轮的游戏时钟与固定说明。详细参数见[机动事项与选路](tactical-actions.md#r2-机动事项与选路合成试推)。

从「R2 战术工坊」用本席凭据连接，勾选所辖部队，选预设、复制或编辑本席卡片、恢复自动继承。自定义卡片可勾选同阵营收件席位；对方可在「友席授权的版本」中复制当前分享版本作为本席草案。改版或撤回分享请重新预览并应用，已复制的草案和冻结原令不会被远程改写。先核对编译参数、分享对象和剧本标价，再确认批量应用。冻结后的原令仍绑定确认时的战术版本。工坊读取与写入均校验当前任职；只读复盘不接受写入。

### 节点时间线、更正与分支重推

中央战区新局采用[临时距离交战 V1](combat/distance-contact.md)，编制细化后替换。旧局对照：在时间线从期初建立分支，选择「原令重推」及来源轮，展开 R2 选项，在「接敌规则」选择「临时 10 km」。逐轮签署到候选线，正式线保持不变；含试验覆盖的分支仅供对照，不能切为正式。选中候选节点，点击「分支地图」看该线的部署、侦察和交战；点击「返回正式线」退出复盘。仅本机主持工作台提供该入口。

R2 正式线选择已发布轮次，点「战果复盘」核对战果、判定表、来源与实际扣账。需要对外提供时，点「预览公开简讯」，核对时钟并确认下载；公开简讯不含战况。席位导出仍从「席位原令」核对本席回执。切线或撤权后重新读取，不再沿用旧摘要。原令重推可[按事件和效果保留](timeline-branch-replay.md)，改变选择后须重新审签。

点击地图左下侧「时间线」，各条分支沿底部按游戏时刻排列。左右方向键选择节点，点击工具展开右侧详情。点击「收起」返回地图，保留侧边入口。旧档首次写入前需确认「升级存档」，请先停止其他写入并保留独立备份。`npm run viewer` 用于只读复盘。

青绿色为正式线，金色为候选分支。点击「标为试验线」可在本机将候选线标蓝。正式切换后，旧线默认隐藏。同刻多次更正只显示最后状态，点击「已更正」节点可查看逐次修改前后的数值。「显示已废弃时间线」展开灰色虚线和同刻原节点；没有旧线时可用「显示同刻原节点」。

1. 选中历史节点，点击「创建分支」。要修正 H+16 的状态就选 H+16；要重算产生该状态的战斗就选 H+12。
2. 在沙盒末端选择「更正状态」，搜索对象，填写新值并「加入更正单」。核对原因、预览差异并确认写入。更正保留同一游戏时刻，使用节点编号区分。锁定 R2 的合成局可选「六维战力裁定」并核对规则值与当前采用值，设置维度、运算及到期时刻，或「恢复自动」。此入口只改分支节点；未启用的 R2 规则包仍不能进入正式审签发布。
3. 点击「原令重推」，选择命令来源和目标节点。逐轮核对试算结果并签署；中断后重新打开时间线，在对应分支选择「重推进度」。待裁材料需按提示提交；资料不足时可取消。取消后保留已提交节点。
4. 在「对比节点」中选正式末端作基准，翻阅差异。点击「定位」查看所选节点的对象坐标，地图兵牌仍为底图原视图，按 Esc 返回。确认切换前填写依据并勾选复核。切换后地图重载，另行复核受影响的战报。

先在本机新目录演练，可运行：

```bash
npm run timeline:sample -- .runtime/timeline-practice --serve
```

样例目录已存在时请换用新目录。合成示例、接口、存档格式与裁定边界见[节点时间线与分支重推](timeline-branch-replay.md)。

### 运行诊断与任务处置

在本机主持工作台打开「运行诊断」。这与记录战斗过程的「推演日志」分开，只读复盘没有这个入口。

- 「AI 任务」显示各席位、请求次数、已知用量和下一次重试时间。先「核对回执」，再决定是否「重试未完成席位」。重试会授权新预算，未加载模型的工作台会等待执行服务接管。「取消任务」不会撤销已提交动作。重试间隔、恢复与升级见[后台任务恢复](dm-agent-deliberation.md)。
- 「诊断日志」按战局隔离，可按 H+、现实时间、模块（如 `runtime`、`commit`）、试算、级别和错误码筛选。指定 H+ 后可「归档整轮」，切换日志来源查看归档；「导出报告」下载当前筛选范围的脱敏 JSON。限制见[日志说明](logging.md)。
- `npm run operations:sample` 在 `.runtime/operations-*` 生成独立合成局并启动本机随机端口，不访问真实模型。蓝方先确认，红方模拟两次重试后停下；点击重试即可完成。关闭服务后保留样本。

### 兵牌与图例

主地图复位后，蓝、红数字分别统计邻近的可见单位，含总部，不含机场。点击数字进入席位视图，双方均按席位分组，`×` 表示多单位，`HQ` 表示总部。点击组牌可从清单选择成员；继续放大显示独立单位。当前显示阈值为远景小于 2 倍、中景 2 至不足 4 倍、近景 4 倍及以上。参战对象在战斗查看时保留单独选择。

右上角「兵牌图例」展示配色。可在剧本目录的 `counter-colors.json` 设置 `campaignId` 和 `seats`，如 `"blue:fulda": {"label":"北约富尔达","color":"#102b68"}`。缺省使用预设席位色或阵营色，文字根据背景亮度调整。显示分组不改变部署和裁判规则。

<a id="fulda-dm"></a>

从地图下沿回放条或「战役时间线」选择 H+0.25 侦察节点，地图自动显示当时的情报态势、已查区域和侦察回执，可切换敌情、报告和席位视角。没有侦察任务时先显示敌情。切回开局或正式轮末时自动收起；其他时点可手动打开「情报态势」。侦察节点仅供复盘，不能据此分叉或更正。

地图默认标出正式复盘节点的地面交战和有目标坐标的独立打击。「全局」统计整条回放，点击跳至最近有战斗的节点。点「本节点战斗」查看全部记录，点击图标打开详情，近邻场次合并计数。R2 旧档用接战前位移及未撤退方的位置估算；缺坐标的记录仅列在清单。战斗与兵牌图层可分别开关。

### 富尔达 1980 双席自主决策

中央战区从八席原编制提取 26 支部队，保留完整图集。用 `node scripts/build-central.mjs` 在编译后重新生成配置。人员、装备效能、训练、战备、战术、通路和战果参数采用测试估值。轮末按城市中心 5 km 范围内存活地面部队判定：敌方独占即失守，双方在场为争夺，无人不转移；红失莱比锡、蓝失美因河畔法兰克福即败，同时失守平局。半径、占领资格与平局为本剧本试用参数。

先 `npm run build`，再 `node scripts/fulda-round.mjs --new` 校验完整地图、另开独立局。以下 `<局号>` 替换为输出目录末段 `fulda-round-xxxxxx`。仅红蓝富尔达两席，各一名 AI 决策人和一名授权 GA。角色提示及可查资料见 [Agent 文档库](../assets/agents/manifest.json)。两个收单步骤使用 `.runtime/dm/llm.json` 联网，会产生费用；中断后核对本局 `usage.jsonl` 再重试同一步骤。

1. `node scripts/fulda-round.mjs --recon <局号>` 仅收侦察决策。GA 审核并向 DM 提议补全，DM 确认具体版本，冻结后裁判发布 H+0.25 回执。本入口按 GM 估值作 15 分钟原地观察，距离上限 8 km，以申请区内期初部署点判定活动迹象，未计地形遮挡。
2. `node scripts/fulda-round.mjs --orders <局号>` 以本席已发布回执为依据，自主决定投入和任务。DM 未指定接战原则或战术时，GA 根据该部队的任务和本席已有情报逐项判断，写明理由；保留明确指示和已有配属战术。经逐条预演、DM 整体确认和联合检查后冻结。审核门禁限本入口。
3. `node scripts/fulda-round.mjs --settle <局号>` 按锁定通路、战备和战术自动试算六维陆战。核对接战、五档概率、RD100 与战损。核实试算后才运行 `node scripts/fulda-round.mjs --publish <局号>` 签署并发布 H+4。
4. `node scripts/fulda-round.mjs --view <局号>` 打开本机工作台。命令审阅切换「侦察」后点「预演本条」，查看申请、观察上限和已发布覆盖。勿分发含凭据的演练目录。`node scripts/fulda-h0.mjs --controlled` 仅供合成单场交战回归，不调用模型。

分遣后的独立部署可在续轮单独受令。双席脚本的 `authorizedUnitIds` 按阶段提供：侦察填部署编号，正式命令填 `movementOptions[].unitId` 对应的编制节点编号。预演和战报显示实际执行的部署。

自动骰试算失败时，请先核对错误码、试算编号及冻结材料。普通 `--settle` 会返回已有回执。排除故障后，若该轮仍为命令已冻结、末次试算失败且没有已完成试算，可运行 `node scripts/fulda-round.mjs --settle <局号> <期初小时> --retry-failed <失败试算编号>`。新试算保留原失败记录和已锁骰稿，重复指定同一编号不会再试算。核对结果后按原 `--publish` 命令签署。交互待骰按[交互骰流程](combat/interactive-dice.md)恢复。

续推时保留局号，依次运行以上 `--recon`、`--orders`、`--settle`、`--publish`，每条命令在局号后附上正式期初小时数。例如 `node scripts/fulda-round.mjs --recon <局号> 4` 从 H+4 开启下一轮，侦察到 H+4.25，正式行动截至 H+8。`<局号>` 为占位符。不填期初只操作首轮；期初与正式时钟不符时停止，避免重复执行误开下一轮。`--view` 仍只需局号。

分支独立续推与手动骰点提交见[主持人交互式 RD100](combat/interactive-dice.md)。

### 查地图和编制

- R2 合成局在「战术工坊」勾选 1–6 个独立部署，点「查询已选部署六维」。独立分遣与主力分别计算；满编只对照同一批获准节点。可核对规则值、采用值、组织度、补给和所属节点的累计战损。缺资料显示待核，权限不完整时只列授权小计。主持人从时间线「对比节点」查看余额改变或特殊裁定带来的战力差异。

- 滚轮缩放、拖动平移，点堆叠数字查看成员。华约按指挥席位分组，北约按阵营分组。XX、X、III、II 分别标记师、旅、团、营。带旗杆的 HQ 可查看驻地、直属人员与当前配属。配置 `combatRadiusKm` 的单位选中后显示范围圈。
- 「兵力与机场」支持名称、代号及 ID 搜索。v0.3.0 收录 92 座机场，其中 76 座主用；72 座可定位，20 座场外机场列入名册。民用机场保留独立归属。
- 「单位总表」收录在图和场外部队。打开编制图可逐级展开、搜索、查看人员装备及导出 SVG。人员、战损和位置跟随时间线；「地图定位」跳转到已部署兵牌。场外母建制单列。
- 编制组件监听 `campaign:selection` 并发出 `campaign:locate`，载荷为 `detail.hour` 和 `detail.nodeId`。取消选择或选中机场时节点为空，地图只定位当前时刻的已部署实体。详见[编制集成](orbat-integration.md)。

### 看情报、命令和交战

- R2 的「席位原令」默认按必用、上级、本级及均衡方案继承；若剧本允许，可在「本次战术」为本次事项指定预设。多单位批量设置与分享见[战术工坊](#r2-合成局与战术工坊)。已登记版本需核对后确认，冻结后不追随卡片改版。

- 在演示的「情报态势」切换 H+0、H+0.25、H+4、H+4.5 和 H+8。对比 H+4 蓝方富尔达席与总部对 BL-017 的报告，可见转报延迟。H+8 目标失联，最后位置保留，可能活动半径增至 9 km。勾选历史观察点查看历次位置。
- 裁判全图支持情报草稿的新建、修订、合并、拆分和导入导出。刷新前先导出；草稿含裁判私有关联，仅供主持人保管。阵营与席位预览读取已发布记录。详见[侦察、情报单位与战斗情报优势](reconnaissance.md)。
- 带有工作存档的主持工作台可直接从「席间通信」旁观频道。「命令审阅」对照原话、格式化候选、未决问题、确认版本和预演图层。「回到正式状态」清除预演。权限及本机访问条件见[命令审阅](command-intent-preview.md)和[阵营通信](dm-agent-deliberation.md)。
- 「推演日志」按已发布的 3A、3B、3C 记录展示空中、地面和独立打击阶段。点指挥部查看已披露的意图和受令单位。3B 可逐场查看开战兵力、近援和损失，按时间核销，后续交战沿用战后余额。「返回当前战局」回到最新正式节点。程序故障排查另查[诊断日志](logging.md)。
- 越境判胜按存活地面单位从德国境内移至境外的起止点计算，以最早移动结束时刻定胜负，同时抵达记平局。途中短暂出境后返回的路径超出该判定范围。现代判胜界与历史边界见[地图说明](germany-overview.md)。

## 剧本资料与发行

- 剧本版本来自 `assets/scenario/scenario.json`。v0.3.0 默认采用[1980 动员方案](mob1980.md)，12 个母建制从 H+0 按分段曲线动员。新局加载 `mob1980.json`，存档续用开局计划。六支美军返德增援按[仓库与换装计划](reforger-pomcus.md)领取装备；其余 17 项场外增援按原计划入场。
- 资料核查：[兵力补齐标准](unit-completion.md)、[编制样例](formation-sample.md)、[地形配准](terrain-sample.md)、[动员规则](mobilization-rules.md)、[动员字段](formation-mobilization.md)、[动员资料](mobilization-research.md)。人员装备数据包含估算，核对历史实有及 R1 初值时请查对应来源。
- `npm run scenario:pack -- --central` 打包双席中央战区测试剧本（附 R2 配置、Agent 文档和基础编制），不加 `--central` 则打包原八席剧本。需要 Python 3，输出 ZIP 和 SHA-256 到 `.runtime/releases/`。随仓库保存的 [1.0.0 测试剧本包](../releases/fulda-central-scenario-1.0.0.zip)与[校验文件](../releases/fulda-central-scenario-1.0.0.zip.sha256)保留旧版单段撤退规则。试用枢纽撤退请使用当前仓库配置新开局，或从当前版本重新打包到独立目录。按包内 `INSTALL.md` 安装，配套引擎和完整战区地图取自相应仓库版本。发布前核对[资源许可](../THIRD_PARTY_NOTICES.md)。
- [历史发行 v0.1.0](https://github.com/c1589190/DashToFulda/releases/tag/scenario-fulda-1980-v0.1.0) 含剧本 ZIP 和校验文件。将两者放在同一目录运行 `sha256sum -c fulda-1980-scenario-0.1.0.zip.sha256`。该命令中的文件名对应这一历史版本。
