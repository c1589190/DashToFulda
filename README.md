# Dash to Fulda

Dash to Fulda 是一款支持真人与 AI 分席指挥的战役级兵棋推演平台。指挥员根据本席掌握的情报组织侦察、协调友军并下达命令。主持人汇总双方行动，试算、裁定并发布战果。复盘时可以沿时间线回看战区态势，追踪一次交战如何改变后续部署。

## 默认开局：《富尔达 1980 · 中央战区（测试）》

北约和华约各一名富尔达指挥员，在完整战区地图上指挥 26 支部队。先侦察，再下达正式命令。地面交战按六维战力、战术执行、动态战果表和 RD100 结算。蓝方守美因河畔法兰克福，红方守莱比锡。编制取自八席原剧本，战力和通路为测试估值。详见[双席自主推演](docs/operations.md#fulda-dm)。

> **R2 战斗面试推：[首轮完整存档（H+0 至 H+4）](https://github.com/c1589190/DashToFulda/releases/tag/r2-ground-fronts-v2-h004) · 进一步测试未完成。** 主持备份已加密，仅涵盖已签署发布的第一轮。完整战役尚未推完，跨评估窗续战和复杂分支重推仍待验证。另开新局可按[中点线与白刃战试推说明](docs/operations.md#独立试推地面战斗面)操作。

平台还支持原八席战局的复盘和以下功能：

- **指挥与协同**：真人和 AI 可分别担任各席，通过阵营频道和席间信件协调计划。席位确认命令后，由主持人冻结本轮命令。
- **情报与侦察**：跟踪报告来源、送达时刻和最后已知位置，对比不同席位在同一时刻掌握的敌情。
- **部队与增援**：从地图兵牌展开编制树，查看人员、装备、配属与累计损失，跟踪部队动员和返德增援换装。
- **裁判与复盘**：主持人审阅命令，处理制空、地面交战和独立打击。每轮发布后可回到历史节点，对照地图、战斗记录和兵力变化。

## 快速开始

安装 **Node.js 20 或更高版本** 和 npm。在仓库根目录安装依赖：

```bash
npm ci
```

### 先看两轮推演

```bash
npm run demo
npm run viewer
```

演示使用预设裁判数据，从 H+0 推进到 H+8，并核对中途读档续推的结果。打开 [本机复盘地图](http://127.0.0.1:4173/)，切换时间线，点击兵牌或打开「情报态势」。首次演示使用 `.runtime/demo/`，再次运行会新建目录，请按终端输出指定复盘路径。参见[存档维护与交接](docs/campaign-care.md)。

### 主持正式战局

本机工作台直接以主持人身份打开。若复盘服务正在占用默认端口，先用 `Ctrl+C` 停止它。需要从外部客户端以主持人身份接入时，在首次开局前设置 `DASHTOFULDA_HOST_TOKEN`。

```bash
npm run play
```

打开 [主持工作台](http://127.0.0.1:4183/)。首次启动从 H+0 开局，再次启动从 `.runtime/central/game/` 续玩。工作台供主持人在可信本机查看全图、审阅命令和旁观席间通信。席位发令与裁判发布通过认证的 `/api/runtime/` 或 MCP 完成。

### 接入 Agent

在另一个终端，从同一仓库根目录启动共享 MCP 服务：

```bash
npm run mcp
```

客户端使用各自的参与者凭据连接 `http://127.0.0.1:8775/mcp`。参见[主持流程与席位分配](docs/decision-runtime-notes.md)、[模型配置](docs/llm-config.md)和[席间通信](docs/dm-agent-deliberation.md)。

## 使用与开发文档

| 想做什么 | 从这里开始 |
| --- | --- |
| 换剧本、设置存档、操作地图 | [启动与工作台手册](docs/operations.md) · [启动配置](config/central.json) |
| 查看作战流程 | [回合裁判规则](docs/combat-resolution.md) · [侦察与情报](docs/reconnaissance.md) · [命令审阅](docs/command-intent-preview.md) |
| 查阅剧本资料 | [战区地图](docs/theater-atlas.md) · [动员计划](docs/mob1980.md) · [返德增援](docs/reforger-pomcus.md) |
| 参与开发 | [架构与开发指南](AGENTS.md) · [项目待办](TODO.md) · [功能规范](openspec/specs/) |

## 开发团队与致谢

由 ConstantinXIV、XiaoBiLeiZheng 与 [DashToFulda 项目贡献者](https://github.com/c1589190/DashToFulda/graphs/contributors) 共同开发。感谢参与剧本资料整理、实际推演和问题复核的指挥员与主持人。

## 开源协议

项目原创程序代码及工具脚本采用 [GNU 通用公共许可证第 3 版或任何后续版本](LICENSE)（`GPL-3.0-or-later`）。剧本、地图、外部数据和第三方组件的来源与许可见[第三方及数据说明](THIRD_PARTY_NOTICES.md)。
