# DashToFulda

## 启动配置与地面战力加成

在仓库根目录运行。`npm run play`、`play:mob1980`、`demo`、`viewer` 和 `mcp` 共用 [config/startup.json](config/startup.json)。路径相对工作目录。个人试验可复制配置到 `.runtime/trial.json`，修改后运行 `DASHTOFULDA_CONFIG=.runtime/trial.json npm run play`。MCP 连接同一局时也指定这份配置。命令行参数和已有的端口、主机、MCP 存档环境变量优先。凭据仍由环境变量或原有命令行参数提供。

- `assetsDir` 指向剧本资源包根目录，加载其中的 `scenario/scenario.json`。地图工作台还需要该目录下的 `terrain/`。更换剧本时为 `saveDir` 选一个未使用的目录。
- `play`、`mcp`、`viewer` 设置监听地址与端口。正式启动和 MCP 默认共用 `saveDir`。`preview` 单独设置试验存档和端口。`viewer.saveDir` 默认读取演示存档。`logDir` 指定日志目录。演示会重建 `.runtime/demo/`。
- `groundPowerBonusPct` 按阵营填写 0 至 100 的百分数，可含小数。`blue` 为北约，`red` 为华约，均默认 0。填写 10 时该方在 R1 地面交战的有效战力乘 1.10，进攻与防御均适用。每场只乘一次，先算攻防比，再计近援。加成不写回基础战力，不改变空战、裁判指定的损失率或既定战果。
- `play` 新局保存加成。旧档未记录加成时按零处理。续局时若剧本编号、版本或加成不符，启动器会停止并保留原档。试验不同加成时请同时换用新存档目录。

正式剧本 v0.3.0 默认采用 [1980 动员方案](docs/mob1980.md)。12 个母建制从 H+0 开始按分段曲线动员。剧本加载时以 `mob1980.json` 覆盖早期调查底表，旧存档继续使用存档内计划。

六支美军返德增援采用独立的 [返德者预置仓库与分批换装计划](docs/reforger-pomcus.md)（`assets/scenario/reforger.json`）：人员提前到场、重装备逐步领取、分库守恒、欧洲盟军提领与袭仓损毁共用一本账，换装结束后才可动员；其余 17 项场外增援及未绑定计划的旧存档保持原逻辑。

新版单回合推演从 [R1 总规程](docs/combat-resolution.md) 开始。开发者见 [实现交接与任务顺序](docs/combat/implementation.md)、[判定表](docs/combat/rules.md) 和 [两轮验收算例](docs/combat/acceptance.md)。相关接口见 [战术行动与侦察](docs/tactical-actions.md) 和 [DM–GM 文游工作流与共享 MCP](docs/decision-runtime-notes.md)。

《富尔达 1980》战役兵棋的独立无界面核心与只读离线复盘。支持各席本人确认、实编/模板汇总与临时配属、固定合成裁判输入的 3A → 3B → 3C 试算、GM 签署与幂等提交、跨轮存档恢复、结构化轮转日志，以及基于真实高程/坡度局部样例的只读地图时间线。在此基础上已实现文档记载的情报与侦察后端：分方情报单位与报告版本、前置侦察请求/冻结/裁定/签署发布、跨轮在途与恢复、3B 战斗情报优势。GM 工作台已支持情报预览与本地草稿，DM 端暂未提供图形界面。DM–GM 上层已实现参与者/任职/委托、共享 MCP（Streamable HTTP 与 stdio）、答疑与披露、两阶段收单、GM 分工工作稿、试算差异、审签发布与战报送达。DM Agent 已接入按任职过滤的 H+0 席位简报、本轮侦察回执、两阶段先行研判进度与主推控制、同阵营席间通信与限时等待、个人工作记忆，以及带并发/预算/等待约束的离线或模型席位执行器。同阵营 DM 可在独立阵营频道群聊，主持人可在工作台「席间通信」窗口只读旁观双方讨论。

> 演示使用**合成裁判数据**：仅验证流程与状态一致性，不代表真实战斗规则、历史兵力或真实地形裁决。地形样例来自现代公开高程，不是 1980 年历史重建。旧包 `old/` 与相邻仓库仅作只读参考，已排除出 Git，构建、测试、演示和复盘均不依赖它们。

## 环境与安装

要求 Node.js >= 20（已在 Node 26 验证）与 npm。

```bash
npm ci
npm run build
npm test
```

`npm test` 编译 TypeScript 并运行全部测试。安装 Chromium 后会同时执行浏览器验收。也可以单独运行下列分组。

| 命令 | 范围 |
| --- | --- |
| `npm run test:core` | `tests/` 根目录的程序测试。需要完整回合时调用 `loadFixture()` 加载 `tests/fixtures/`，按样例名单验证行为。 |
| `npm run test:scenario` | `tests/scenario/` 验证《富尔达 1980》的八席名单、编制、装备、动员与增援数据。 |
| `npm run test:integration` | `tests/integration/` 验证正式剧本收单和跨轮运行，以及使用合成数据的 MCP 与浏览器联调。 |

测试入口按 `tests/` 下的 `*.test.ts` 发现文件，忽略 `dist/` 中已改名或移除的旧用例。正式剧本使用 `loadScenario()`，集成测试从 `meta.seats` 读取名单。

## 剧本独立发行

[富尔达 1980 v0.1.0](https://github.com/c1589190/DashToFulda/releases/tag/scenario-fulda-1980-v0.1.0) 提供剧本 ZIP 和 SHA-256 校验文件。剧本版本来自 `assets/scenario/scenario.json` 的 `version`，新战局在开局时记录 `scenarioVersion`。旧存档按原版本继续读取。

在仓库根目录运行 `npm run scenario:pack`（需要 Python 3）可在 `.runtime/releases/` 生成独立数据包。下载后在两个文件所在目录执行 `sha256sum -c fulda-1980-scenario-0.1.0.zip.sha256`。解压后按包内 `INSTALL.md` 安装。包中包含开局、两轮示例、编制与部署、装备目录、机场、作战半径、局部地形及来源说明。运行引擎和完整战区地图随对应标签的仓库提供。

## 开局与续玩

`npm run play` 在 `http://127.0.0.1:4173/` 启动《富尔达 1980》。第一次从 H+0 开局，再次启动读取 `.runtime/fulda-1980`。首次主持前在本地环境设置 `DASHTOFULDA_HOST_TOKEN`。地图、单位总表和编制图共用正式存档。八席发令、裁定和发布通过认证的 `/api/runtime/` 或连接同一存档的 MCP 完成，见下文。地图页面暂未提供发令表单。

当前 v0.3.0 剧本为八席，双方各有总部、富尔达、北德和南德。场外母建制列入单位总表，不继承指挥部位置。人员装备按母账与估算分配入账，历史实有、动员与 R1 初值仍待复核。小型合成场景仅供 `tests/fixtures/` 回归使用。

`assets/scenario/airbases.json` 收录 92 座机场，其中 76 座主用。点击「兵力与机场」可搜索全部机场。旧账标记在图的 72 座可定位，20 座场外机场只列入名册。民用机场保留独立归属。开发时可用 `python3 scripts/build_legacy_airbases.py` 从本地交接资料重新提取，运行剧本无需 `old/`。

## 同一剧本的两轮自动演示

```bash
npm run demo
```

演示会：

1. 标明合成裁判数据来源，并生成连续执行的演示存档 `.runtime/demo/official`（H+0 → H+4 → H+8）。
2. 另建 `.runtime/demo/resume`，先执行 H+0 → H+4，再由**新子进程**（`dist/src/demo/continue-round.js`）读取 H+4 正式存档续推到 H+8。
3. 比对连续执行与新进程恢复的最终正式状态摘要、两条独立历史记录与历史摘要；输出通过结果与演示存档路径。

运行示例（当前样例输出）：

```text
富尔达 1980 · 两轮推演
连续执行：H+0 → H+4 → H+8；历史记录 2 条；正式状态摘要 …
新进程恢复：从 H+4 续推到 H+8；历史记录 2 条；正式状态摘要 …
一致性校验：通过（连续结果、恢复结果与两条历史记录一致）
演示存档：.runtime/demo/official
离线复盘：运行 npm run viewer（默认读取上述演示存档）
```

## 离线只读复盘

```bash
npm run viewer
# 或指定存档/端口并尝试自动打开浏览器
npm run viewer -- --save .runtime/demo/official --port 4173 --open
```

- 默认读取 `.runtime/demo/official`（先运行 `npm run demo`），在本机 `127.0.0.1:4173` 启动只读服务并打印访问地址。
- 页面显示分层设色高程底图、图例、兵牌、机场、当前正式时间与选中时刻、相邻节点变化摘要与本地二进制地形点查；仅展示已发布节点 H+0/H+4/H+8，不绘制推测路线，不提供发令/回档/写盘。
- 页面与 API 不暴露私令、裁判私有说明、日志或候选内容；浏览前后存档文件摘要保持一致。验收记录见 [只读复盘浏览器验收](docs/viewer-acceptance.md)。


## 情报、侦察与战斗情报优势

后端流程与数据记录见 [前置侦察、情报单位与阵营视野](docs/reconnaissance.md)。主要能力：

- 分方情报单位、报告版本与更正、按席位与指定游戏时刻查询、收件与送达记录、可能活动区，以及不占真实编制/库存的 GM 私有目标关联（零/一/多目标、合并、拆分）。
- 前置侦察请求（文字地点、几何区域、本方情报引用）、DM 确认、全席冻结、GM 裁定、覆盖与状态核验、未执行/中止/部分/完成/跨轮在途、分方与反向报告；不依赖隐藏敌军事前可行性。
- 侦察结果由 GM 签署并原子发布到 `recon/` 节点，重试取回原收据、失败不重复裁定或消耗；正式命令与试算绑定发布版本，3A 继承剩余架次，3B/3C 继承决策生效时间、单位占用并拦截重复份额。
- 3B 交战按双方引用报告裁定 I0–I4 与相对优势（轻微/明确/显著/压倒性），拒绝迟到、过期、误报、无关和已被取代的报告，效果不得重复叠加；分方投影不泄露对手等级、报告或差值。
- 现有两轮演示与只读复盘保持兼容；合成场景回合可通过 `recon` 字段启用前置侦察，服务入口为 `publishScenarioRecon` 与 `executeScenarioRound`。

## DM–GM 应用服务与共享 MCP

模型配置见 [LLM 配置管理](docs/llm-config.md)。运行 `npm run llm:check` 可离线查看各席生效的协议、生成参数和并发组上限。未指定的生成参数由供应商决定。

真人主持流程与离线演示分离：保留 `executeScenarioRound()` 用于合成演示和回归，实时流程由 `DecisionRuntimeService` 分步执行。工作状态保存在存档目录下的 `work/`，正式快照和历史格式不变，只有正式发布才推进时钟。

```bash
npm run build
# 首次初始化主推并启动共享 Streamable HTTP MCP（127.0.0.1:8765/mcp）
node dist/src/mcp/serve.js --save <存档目录> --host-token <主推凭据> --port 8765
# stdio 转接（Pi/DSH 本地接入）
DASHTOFULDA_TOKEN=<参与者凭据> node dist/src/mcp/serve.js --save <存档目录> --stdio --token <参与者凭据>
```

- 连接凭据对应参与者和当前有效任职/委托；工具不接收角色声明。支持参与者分配/撤权、GA 席位委托、行动草稿/确认/退回/撤回、侦察与正式命令冻结、侦察发布、情报查询、询问与答复披露、GM 任务与工作稿、试算/差异/签署/发布、战报送达与分方导出，以及 `seat_briefing`、`recon_receipt`、`activity_*`、`communication_*`、`chat_*` 与 `decision_memory_*`。
- DM 席位简报按当前任职和游戏时点过滤；侦察发布后的情报查询、答复引用校验、简报与回执读取本轮发布节点。两阶段研判不推进时钟，敌对阵营通信默认拒绝；换任后旧任权限立即失效，新任职按席位重新校验。个人记忆只保存可见事实、决定、承诺和未办事项，不保存模型对话。
- 阵营群聊按当前剧本席位动态生成频道，保存在独立的 `work/chat/H###.json`，不改变回合版本、原令摘要、独审封存或裁判工作稿。同阵营 DM 可发送、`@`、引用回复与增量读取；主持人只读旁观双方频道；独审员、裁判与 GA 无访问权；冻结后群聊只读。Agent 仅在被 `@` 或发言被引用时按需唤醒，普通群消息不强制回复，仍受并发、预算与步数约束。详见 [DM Agent 研判与席间通信](docs/dm-agent-deliberation.md)。
- 写操作携带 `operationId`，更新已有对象携带 `expectedVersion`；重复操作取回原收据，同编号不同内容或版本不符返回稳定冲突码，可用 `operation_receipt` 查询。
- 代录保留玩家来源、GA、委托、版本和内容摘要；确认绑定版本与摘要，改稿或退回后旧确认失效。签署人来自当前授权，正式流程拒绝 `gm-synthetic`。
- GM 工作台可通过 `src/runtime/http-api.ts` 的认证接口读取进度、待办并执行同一服务操作；原有只读复盘默认仍拒绝写方法。
- 命令意图链路支持 GM Agent、DM Agent 与 GA 代收真人原话并保存 GA 格式化候选、未决问题和版本摘要；GA/GM Agent 不能代替本席 DM 确认。`command_preview` 在正式状态副本上只读预演单位移动、航空任务、接触区域、警告与差异，不写正式账本、不推进时钟、不消耗资源。地图工作台「命令审阅」面板并排展示原话与格式化命令、确认状态和未发布预演，详见 [命令意图、GA 翻译与只读地图预演](docs/command-intent-preview.md)。
- 详细架构、工具、权限、存储和验收说明见 [DM–GM 文游工作流与共享 MCP](docs/decision-runtime-notes.md)。

## 战役推演工作台

状态栏区分当前战局和历史复盘。点击 3A、3B、3C 可跳到对应的已发布记录。点击「返回当前战局」回到本次加载的最新正式节点。兵力与机场窗口支持按名称、代号或 ID 搜索。决策席位、兵力清单与地图共用单位档案，点击指挥部直接查看驻地、直属兵力、配属部队和建制下级。

演示剧本从 `assets/scenario/intelligence/` 加载期初报告及两轮侦察数据。直接打开「情报态势」，切换 H+0、H+0.25（侦察）、H+4、H+4.5（侦察）和 H+8。对比 H+4 蓝方富尔达席与总部的 BL-017，可见转报延迟。到 H+8，该目标失联，最后已知位置保留，可能活动半径增至 9 km。勾选历史观察点可查看该目标历次位置。「查看样例」另有一份独立静态样例。

工作台对正式存档只读。裁判全图允许新建、修订、合并、拆分情报并导入导出本地草稿。刷新页面前请导出，文件含裁判关联，不要发给玩家。草稿不会自动签署或写回正式盘面。阵营及席位预览始终读取已发布记录。整个工作台仅供可信 GM 本机使用，视角切换用于复核，服务未提供玩家身份认证。

决策席位根据冻结记录显示 DM 确认和 GM 签署摘要核对结果。记录未保留 GA 起草者，页面不推断身份或实时进度。

存在 `work/` 工作存档时，顶栏「席间通信」供真人主持人输入凭据后只读旁观蓝红双方频道、阶段分隔与历史回合，关闭窗口即清除凭据和当前视图。顶栏「命令审阅」可查看每个席位的真人原话、GA 格式化命令、未决问题、版本、来源、确认状态与未发布预演；默认本机 GM viewer 将只读访问绑定到存档中的 GM/主推身份，无需额外浏览器令牌。非 loopback 地址访问仍需授权凭据。选择版本可触发只读预演或显示过期版本错误，地图绘制单位轨迹、航空任务、接触区域和警告；「回到正式状态」清除预演图层。审阅与预演不修改工作存档、正式存档或时钟，公开投影和敌方席位不返回命令正文。详见[命令意图与只读预演说明](docs/command-intent-preview.md)。

顶栏「单位总表」可以搜索在图和场外部队。从总表或单位档案打开编制图，按级展开、搜索、查看分队人员装备和导出 SVG。图中的当前兵力、累计战损和位置跟随时间线。点击「地图定位」返回对应部署兵牌，场外部队禁用定位。

编制组件监听 `window` 上的 `campaign:selection` 事件，读取 `detail.hour` 和 `detail.nodeId`，取消选择或选中机场时节点标识为空。组件发出 `campaign:locate` 事件时使用相同字段，地图只响应当前所选时刻且已有部署实体的节点。

德国战区共用一张地图。用滚轮连续缩放，拖动平移，复位回到战区范围。兵牌按屏幕间距合并同方邻近单位，点击堆叠数字查看成员并定位。师、旅、团、营分别标为 XX、X、III、II。带旗杆的 HQ 是指挥部，可查看驻地、直属人员和当前配属。六处驻地、级别及人员为演示设定。点击单兵牌查看现有人数、装备、标准模板和累计损失。窗口可拖动标题栏、调整大小或关闭。

「推演日志」随时间线切换，展示已发布回合的 3A、3B、3C 记录、资源核算和终局判定。制空结论、位移、交战损失和机场损伤来自合成裁定。引擎核对时间窗和份额，按期初机场系数折算架次，核销损失和修复。失败及未签署试算仍留在本地诊断日志，页面不展示私令。

判胜暂按存活地面单位从德国境内移动至境外计算。以本轮最早的移动结束时刻决定胜方，双方同时抵达记平局。只有起点和终点，无法识别途中短暂出境。使用现代国界，适用于本游戏约定。全国底图与边界的数据来源见[地图说明](docs/germany-overview.md)。

## 局部战斗与席位决策

点击指挥部查看截至选中时刻各轮已公开的决策意图和受令单位，点击记录切换时点。意图来自命令冻结时的白名单，旧存档未记录的内容保留为空。推演日志按阶段显示蓝红双方同类数量占比，缺失值和双方均为零时显示空条。3B 逐场列出开战兵力、近援和本场损失，可在地图上定位合成交战地点。系统按时间顺序核销，禁止同一单位重叠参战，延续上一场战后余额。战斗配对、地点和战损仍由剧本提供。

作战单位可配置 `combatRadiusKm`。选中时按地理坐标绘制范围圈。缺少半径的单位不绘制范围圈。

## 目录与职责

| 路径 | 内容 |
|---|---|
| `src/logging/` | 结构化日志白名单、脱敏、单条上限与轮转文件 sink（见 [日志说明](docs/logging.md)） |
| `src/formations/` | 实编/可选模板/直属数量汇总、重复与循环校验、临时指挥配属 |
| `src/orders/` | GA 候选、DM 确认、全席冻结与不可变原令 |
| `src/simulation/` | 3A/3B/3C 分阶段试算、设施跨轮状态、GM 签署与稳定摘要、战斗情报优势校验 |
| `src/intelligence/` | 分方情报单位、报告版本与更正、分方查询投影、私有链接与地面接敌条件 |
| `src/reconnaissance/` | 前置侦察请求/冻结/裁定/发布、覆盖与资源核验、跨轮在途与试算约束 |
| `src/storage/` | 原子写入、稳定摘要、按轮历史与独立状态快照、侦察发布节点、幂等提交与中断恢复 |
| `src/terrain/` | 富尔达局部离线栅格加载、Web Mercator 配准与点查 |
| `src/runtime/` | 参与者/任职/委托、工作存档、收单、命令意图/GA 翻译/只读预演、答疑披露、裁判工作稿、试算差异、发布与送达、席位简报/回执、研判、席间通信与阵营群聊、个人记忆与席位执行器（含 GM 工作台 HTTP 接口） |
| `src/mcp/` | 共享 MCP 工具（含命令意图/预演、AI 调度、冻结预检、裁判工作表与批量战报）、Streamable HTTP 会话与 stdio 入口（与 DSH/Pi 共用） |
| `src/review/` | 只读时间线、相邻节点变化摘要与复盘投影 |
| `src/viewer/` | 本机只读 HTTP 服务与静态页面 |
| `src/demo/`、`src/scenario/` | 正式开局、剧本加载、两轮自动演示与续推 |
| `assets/scenario/`、`assets/samples/` | 富尔达 1980 剧本、版本化动员计划与编制样例 |
| `assets/legacy/` | 旧版《富尔达 1980》H+0 111 个母建制的采集表、实编树、部署与复核（见 [H+0 部队数据补齐标准](docs/unit-completion.md)） |
| `assets/terrain/` | 富尔达局部 320×256 高程/坡度样例与来源许可元数据（见 [地形样例](docs/terrain-sample.md)） |
| `docs/` | 调查文档、日志/编制样例/地形/浏览器验收说明 |
| `openspec/` | 主规范与各阶段变更（含 `implement-decision-runtime`） |

## 运行产物与日志

- 运行产物、演示存档、日志与构建输出均写入 `.runtime/`、`dist/`、`node_modules/`，已在 `.gitignore` 中忽略。
- 日志为 JSON 行，默认每份 1 MiB、含当前文件保留 3 份、单条记录上限 4096 UTF-8 字节，可通过 `RotatingFileSink` 配置。演示日志位于 `.runtime/logs/`；设置 `DASHTOFULDA_LOG_DEBUG=1` 可打开白名单内的逐单位调试字段。字段与脱敏规则见 [日志说明](docs/logging.md)。
- 快照只保存当前恢复所需状态，不嵌入历轮历史、地图/地形资源或私令说明；历史按轮独立存放。提交中断时只加载上一正式指针，恢复结果记入 `store.recovered` 日志。

## 数据与规范

- [初期调查与复用范围](docs/initial-research.md)
- [旧版战役数据字典](docs/legacy-data-model.md) 与 [回合流程](docs/turn-workflow.md)
- [编制样例字段说明](docs/formation-sample.md)、[地形样例与配准](docs/terrain-sample.md)、[日志说明](docs/logging.md)、[动员规则表](docs/mobilization-rules.md)、[动员剧本字段](docs/formation-mobilization.md)、[动员资料核查](docs/mobilization-research.md)、[返德者预置仓库与换装说明](docs/reforger-pomcus.md)
- [H+0 部队数据补齐标准](docs/unit-completion.md) 与全量旧账目录 [assets/legacy/README.md](assets/legacy/README.md)
- 主规范位于 `openspec/specs/`；首个里程碑变更位于 `openspec/changes/bootstrap-campaign-core/`，情报与侦察变更位于 `openspec/changes/implement-intelligence-recon/`，DM–GM 应用服务与共享 MCP 变更位于 `openspec/changes/implement-decision-runtime/`，DM Agent 研判与通信变更位于 `openspec/changes/implement-dm-agent-deliberation/`。可用 `openspec validate --all --strict` 检查规范格式。
