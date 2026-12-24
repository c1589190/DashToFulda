# 启动与工作台手册

[快速开始](../README.md) · [主持人与席位工作流](decision-runtime-notes.md) · [开发指南](../AGENTS.md)

## 开局、存档与配置

在仓库根目录运行 `npm ci`。`play`、`play:mob1980`、`demo`、`viewer` 和 `mcp` 共用 [config/startup.json](../config/startup.json)，路径相对工作目录。命令行选项优先。使用同一战局的进程要指向同一存档；同一时刻只安排一个入口写盘。

| 配置项 | 用途 |
| --- | --- |
| `assetsDir` | 资源根目录，包含 `scenario/scenario.json`，地图另需 `terrain/` 等数据 |
| `saveDir` | `play` 和 MCP 默认共用的正式存档 `.runtime/fulda-1980/` |
| `preview` | `npm run play:mob1980` 使用独立试验目录和端口 4174 |
| `play`、`viewer` | 默认均使用 `127.0.0.1:4173`，并行运行时选择不同端口 |
| `viewer.saveDir` | 只读复盘默认打开 `.runtime/demo/official/` |
| `mcp` | 共享服务默认使用 `127.0.0.1:8765`，可通过 `--save` 或 `DASHTOFULDA_SAVE` 指定存档 |
| `logDir` | 默认 `.runtime/logs/`，程序、MCP、演示分别写入 `campaign.log`、`mcp.log`、`demo.log` 和 `demo-continue.log` |
| `combatRules` | 新局规则选择与清单；随开局锁定，改参数请另开存档 |

运行 `npm run play`，通过本机地址打开工作台。首次启动自动初始化主持工作区，指挥所、席间通信、命令审阅与时间线均可直接打开。若希望外部客户端也能以主持人身份连接，请在首次初始化前设置 `DASHTOFULDA_HOST_TOKEN` 并妥善保存。

在另一个终端运行 `npm run mcp` 即可接入已初始化的战局。HTTP 客户端以参与者的 Bearer 凭据认证。使用 stdio 时先 `npm run build`，再让客户端以 `DASHTOFULDA_TOKEN` 为连接凭据启动 `node dist/src/mcp/serve.js --stdio`。诊断信息与标准输出分开。模型配置和并发检查见 [LLM 配置](llm-config.md)；`npm run llm:check` 可离线检查生效配置。

### 端口占用与同局复用

`play` 与只读 `viewer` 启动时先绑定端口，成功后再初始化。交互终端遇到冲突可按提示选择，回车取消。脚本环境直接返回错误，无需等待输入。

- `npm run play -- --reuse`：核对本机实例标识、存档实际路径、战局号、工作区、剧本目录与读写模式，匹配时打印现有地址。用浏览器打开该地址。复盘可用 `npm run viewer -- --reuse --open`。
- `npm run play -- --alternate`：端口被其他服务占用时换到系统分配的可用端口。`--port 0` 直接请求随机端口。使用终端打印的实际地址；`--cancel` 取消冲突启动。
- `EADDRINUSE` 表示端口不能绑定；`CAMPAIGN_IN_USE` 表示该用户已启动同局写入工作台，换端口不能绕过；`INSTANCE_BUSY` 时先核对本机进程及用户目录 `.dashtofulda-instances` 登记情况。切换正式分支后如原登记的工作区不再匹配，请回到原窗口或先正常关闭原服务。登记只协调本机同用户启动器，不能替代跨机器或 MCP 写入协调。

### 另开一局

复制配置文件，先将副本中的 `saveDir` 改为新目录，再启动。若使用 MCP，给服务进程设置相同的 `DASHTOFULDA_CONFIG`。

```bash
mkdir -p .runtime
cp config/startup.json .runtime/trial.json
# 编辑 .runtime/trial.json，指定新的 saveDir 后执行：
DASHTOFULDA_CONFIG=.runtime/trial.json npm run play
```

- `groundPowerBonusPct` 按阵营填写 0 至 100 的百分数，可含小数。`blue` 为北约，`red` 为华约，默认均为 0。填写 10 时，该方在 R1 地面交战的有效战力乘 1.10，攻防均适用。每场只乘一次，先算攻防比，再计近援。基础战力、空战和裁判指定的损失率保持原值。
- 新局保存加成；旧档缺省按零处理。剧本编号、版本或加成不匹配时，启动器保留原档并停止。更换剧本或试验加成时另选目录。正式档、试验档与剧本都应放在 `.runtime/demo/` 之外。
- 新局必须在 `combatRules` 中声明 `schemaVersion: 1`、`version`（`traditional`、`R1` 或 `R2`）、`synthetic` 和 `rules`。默认配置显式选传统；旧档无清单时仍按原轮分流。可选 `components` 数组，每项填 `kind`、`version`、`visibility` 和 JSON 对象 `value`；主持私有内容用 `host`，剧本资源用 `scenario`。支持 `equipment`、`personnel`、`scene`、`intensity`、`budget`、`dice`、`tactic` 七类引用，内容和可见范围一并锁定。
- R1 裁判输入填写 `rulesVersion: "R1"`、开局 `rules` 同一份 JSON 和该对象的 `digestOf(rules)`。从仓库根目录先 `npm run build`，再以 `node --input-type=module -e 'import {readStartup} from "./dist/src/config/startup.js"; import {digestOf} from "./dist/src/storage/digest.js"; console.log(digestOf(readStartup().combatRules.rules))'` 计算当前配置的摘要（命令沿用 `DASHTOFULDA_CONFIG`）。摘要或版本不符时返回 `RULES_DIGEST_MISMATCH`，不改写旧局。
- R2 仅允许对标为合成的剧本使用独立目录及 `synthetic: true` 建档。当前可校验、存储和恢复规则清单；尝试结算或正式发布返回 `RULES_NOT_READY`，不会改用 R1。用仓库的 `tests/fixtures` 作 `assetsDir` 可复核合成开局与阻断，不用于正式剧本。
- `current.json` 指向正式状态，`states/` 为快照，`history/` 按轮保存历史，`recon/` 保存侦察发布节点，`work/` 包含席位、回合、试算与通信。备份前先停止写入，保留完整战局目录及资源引用。交接前检查私令、凭据和阵营可见范围，避免打包整个 `.runtime/`。

## 两轮演示与复盘

[存档维护与交接](campaign-care.md) 提供只读检查、副本迁移、手动清理、交接与恢复命令。

`npm run demo` 使用合成裁判输入首次创建 `.runtime/demo/`，已存在时另建随机后缀目录，复盘请指定输出路径。`official/` 连续推进 H+0 → H+4 → H+8；`resume/` 从 H+4 由新进程续推。程序对比最终状态摘要和两轮历史摘要。复盘时可另选存档和端口：

```bash
npm run viewer -- --save .runtime/demo/official --port 4175 --open
```

复盘服务读取已发布节点。工作台供可信主持人本机使用，全图和席位视角用于主持复核。玩家通过各自授权的席位接口读取情报。参见[复盘验收](viewer-acceptance.md)。

### 节点时间线、更正与分支重推

点击地图左下侧「时间线」，各条分支沿底部按游戏时刻排列。左右方向键选择节点，点击工具展开右侧详情。点击「收起」返回地图，保留侧边入口。旧档首次写入前需确认「升级存档」，请先停止其他写入并保留独立备份。`npm run viewer` 用于只读复盘。

青绿色为正式线，金色为候选分支。点击「标为试验线」可在本机将候选线标蓝。正式切换后，旧线默认隐藏。同刻多次更正只显示最后状态，点击「已更正」节点可查看逐次修改前后的数值。「显示已废弃时间线」展开灰色虚线和同刻原节点；没有旧线时可用「显示同刻原节点」。

1. 选中历史节点，点击「创建分支」。要修正 H+16 的状态就选 H+16；要重算产生该状态的战斗就选 H+12。
2. 在沙盒末端选择「更正状态」，搜索对象，填写新值并「加入更正单」。核对原因、预览差异并确认写入。更正保留同一游戏时刻，使用节点编号区分。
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

### 查地图和编制

- 滚轮缩放、拖动平移，点堆叠数字查看成员。华约按指挥席位分组，北约按阵营分组。XX、X、III、II 分别标记师、旅、团、营。带旗杆的 HQ 可查看驻地、直属人员与当前配属。配置 `combatRadiusKm` 的单位选中后显示范围圈。
- 「兵力与机场」支持名称、代号及 ID 搜索。v0.3.0 收录 92 座机场，其中 76 座主用；72 座可定位，20 座场外机场列入名册。民用机场保留独立归属。
- 「单位总表」收录在图和场外部队。打开编制图可逐级展开、搜索、查看人员装备及导出 SVG。人员、战损和位置跟随时间线；「地图定位」跳转到已部署兵牌。场外母建制单列。
- 编制组件监听 `campaign:selection` 并发出 `campaign:locate`，载荷为 `detail.hour` 和 `detail.nodeId`。取消选择或选中机场时节点为空，地图只定位当前时刻的已部署实体。详见[编制集成](orbat-integration.md)。

### 看情报、命令和交战

- 在演示的「情报态势」切换 H+0、H+0.25、H+4、H+4.5 和 H+8。对比 H+4 蓝方富尔达席与总部对 BL-017 的报告，可见转报延迟。H+8 目标失联，最后位置保留，可能活动半径增至 9 km。勾选历史观察点查看历次位置。
- 裁判全图支持情报草稿的新建、修订、合并、拆分和导入导出。刷新前先导出；草稿含裁判私有关联，仅供主持人保管。阵营与席位预览读取已发布记录。详见[侦察、情报单位与战斗情报优势](reconnaissance.md)。
- 带有工作存档的主持工作台可直接从「席间通信」旁观频道。「命令审阅」对照原话、格式化候选、未决问题、确认版本和预演图层。「回到正式状态」清除预演。权限及本机访问条件见[命令审阅](command-intent-preview.md)和[阵营通信](dm-agent-deliberation.md)。
- 「推演日志」按已发布的 3A、3B、3C 记录展示空中、地面和独立打击阶段。点指挥部查看已披露的意图和受令单位。3B 可逐场查看开战兵力、近援和损失，按时间核销，后续交战沿用战后余额。「返回当前战局」回到最新正式节点。程序故障排查另查[诊断日志](logging.md)。
- 越境判胜按存活地面单位从德国境内移至境外的起止点计算，以最早移动结束时刻定胜负，同时抵达记平局。途中短暂出境后返回的路径超出该判定范围。现代判胜界与历史边界见[地图说明](germany-overview.md)。

## 剧本资料与发行

- 剧本版本来自 `assets/scenario/scenario.json`。v0.3.0 默认采用[1980 动员方案](mob1980.md)，12 个母建制从 H+0 按分段曲线动员。新局加载 `mob1980.json`，存档续用开局计划。六支美军返德增援按[仓库与换装计划](reforger-pomcus.md)领取装备；其余 17 项场外增援按原计划入场。
- 资料核查：[兵力补齐标准](unit-completion.md)、[编制样例](formation-sample.md)、[地形配准](terrain-sample.md)、[动员规则](mobilization-rules.md)、[动员字段](formation-mobilization.md)、[动员资料](mobilization-research.md)。人员装备数据包含估算，核对历史实有及 R1 初值时请查对应来源。
- `npm run scenario:pack` 需要 Python 3，输出到 `.runtime/releases/`。按包内 `INSTALL.md` 安装，配套引擎和完整战区地图取自相应仓库版本。发布前核对[资源许可](../THIRD_PARTY_NOTICES.md)。
- [历史发行 v0.1.0](https://github.com/c1589190/DashToFulda/releases/tag/scenario-fulda-1980-v0.1.0) 含剧本 ZIP 和校验文件。将两者放在同一目录运行 `sha256sum -c fulda-1980-scenario-0.1.0.zip.sha256`。该命令中的文件名对应这一历史版本。
