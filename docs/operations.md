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

在 Bash 中可交互输入首次主持凭据。请将凭据另存于安全位置，续用该身份时需要同一凭据。

```bash
read -rsp '主持凭据: ' DASHTOFULDA_HOST_TOKEN && echo
export DASHTOFULDA_HOST_TOKEN
npm run play
```

在另一个终端运行 `npm run mcp` 即可接入已初始化的战局。HTTP 客户端以参与者的 Bearer 凭据认证。使用 stdio 时先 `npm run build`，再让客户端以 `DASHTOFULDA_TOKEN` 为连接凭据启动 `node dist/src/mcp/serve.js --stdio`。诊断信息与标准输出分开。模型配置和并发检查见 [LLM 配置](llm-config.md)；`npm run llm:check` 可离线检查生效配置。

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
- `current.json` 指向正式状态，`states/` 为快照，`history/` 按轮保存历史，`recon/` 保存侦察发布节点，`work/` 包含席位、回合、试算与通信。备份前先停止写入，保留完整战局目录及资源引用。交接前检查私令、凭据和阵营可见范围，避免打包整个 `.runtime/`。

## 两轮演示与复盘

`npm run demo` 使用合成裁判输入重建 `.runtime/demo/`。`official/` 连续推进 H+0 → H+4 → H+8；`resume/` 从 H+4 由新进程续推。程序对比最终状态摘要和两轮历史摘要。复盘时可另选存档和端口：

```bash
npm run viewer -- --save .runtime/demo/official --port 4175 --open
```

复盘服务读取已发布节点。工作台供可信主持人本机使用，全图和席位视角用于主持复核。玩家通过各自授权的席位接口读取情报。参见[复盘验收](viewer-acceptance.md)。

### 查地图和编制

- 滚轮缩放、拖动平移，点堆叠数字查看成员。华约按指挥席位分组，北约按阵营分组。XX、X、III、II 分别标记师、旅、团、营。带旗杆的 HQ 可查看驻地、直属人员与当前配属。配置 `combatRadiusKm` 的单位选中后显示范围圈。
- 「兵力与机场」支持名称、代号及 ID 搜索。v0.3.0 收录 92 座机场，其中 76 座主用；72 座可定位，20 座场外机场列入名册。民用机场保留独立归属。
- 「单位总表」收录在图和场外部队。打开编制图可逐级展开、搜索、查看人员装备及导出 SVG。人员、战损和位置跟随时间线；「地图定位」跳转到已部署兵牌。场外母建制单列。
- 编制组件监听 `campaign:selection` 并发出 `campaign:locate`，载荷为 `detail.hour` 和 `detail.nodeId`。取消选择或选中机场时节点为空，地图只定位当前时刻的已部署实体。详见[编制集成](orbat-integration.md)。

### 看情报、命令和交战

- 在演示的「情报态势」切换 H+0、H+0.25、H+4、H+4.5 和 H+8。对比 H+4 蓝方富尔达席与总部对 BL-017 的报告，可见转报延迟。H+8 目标失联，最后位置保留，可能活动半径增至 9 km。勾选历史观察点查看历次位置。
- 裁判全图支持情报草稿的新建、修订、合并、拆分和导入导出。刷新前先导出；草稿含裁判私有关联，仅供主持人保管。阵营与席位预览读取已发布记录。详见[侦察、情报单位与战斗情报优势](reconnaissance.md)。
- 带有工作存档的主持工作台可从「席间通信」凭据入口旁观频道。「命令审阅」对照原话、格式化候选、未决问题、确认版本和预演图层。「回到正式状态」清除预演。权限及本机访问条件见[命令审阅](command-intent-preview.md)和[阵营通信](dm-agent-deliberation.md)。
- 「推演日志」按已发布的 3A、3B、3C 记录展示空中、地面和独立打击阶段。点指挥部查看已披露的意图和受令单位。3B 可逐场查看开战兵力、近援和损失，按时间核销，后续交战沿用战后余额。「返回当前战局」回到最新正式节点。程序故障排查另查[诊断日志](logging.md)。
- 越境判胜按存活地面单位从德国境内移至境外的起止点计算，以最早移动结束时刻定胜负，同时抵达记平局。途中短暂出境后返回的路径超出该判定范围。现代判胜界与历史边界见[地图说明](germany-overview.md)。

## 剧本资料与发行

- 剧本版本来自 `assets/scenario/scenario.json`。v0.3.0 默认采用[1980 动员方案](mob1980.md)，12 个母建制从 H+0 按分段曲线动员。新局加载 `mob1980.json`，存档续用开局计划。六支美军返德增援按[仓库与换装计划](reforger-pomcus.md)领取装备；其余 17 项场外增援按原计划入场。
- 资料核查：[兵力补齐标准](unit-completion.md)、[编制样例](formation-sample.md)、[地形配准](terrain-sample.md)、[动员规则](mobilization-rules.md)、[动员字段](formation-mobilization.md)、[动员资料](mobilization-research.md)。人员装备数据包含估算，核对历史实有及 R1 初值时请查对应来源。
- `npm run scenario:pack` 需要 Python 3，输出到 `.runtime/releases/`。按包内 `INSTALL.md` 安装，配套引擎和完整战区地图取自相应仓库版本。发布前核对[资源许可](../THIRD_PARTY_NOTICES.md)。
- [历史发行 v0.1.0](https://github.com/c1589190/DashToFulda/releases/tag/scenario-fulda-1980-v0.1.0) 含剧本 ZIP 和校验文件。将两者放在同一目录运行 `sha256sum -c fulda-1980-scenario-0.1.0.zip.sha256`。该命令中的文件名对应这一历史版本。
