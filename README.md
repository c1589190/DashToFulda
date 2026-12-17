# DashToFulda

《富尔达 1980》战役兵棋的独立无界面核心与只读离线复盘。首个里程碑实现六席本人确认、实编/模板汇总与临时配属、固定合成裁判输入的 3A → 3B → 3C 试算、GM 签署与幂等提交、跨轮存档恢复、结构化轮转日志，以及基于真实高程/坡度局部样例的只读地图时间线。

> 演示使用**合成裁判数据**：仅验证流程与状态一致性，不代表真实战斗规则、历史兵力或真实地形裁决。地形样例来自现代公开高程，不是 1980 年历史重建。旧包 `old/` 与相邻仓库仅作只读参考，已排除出 Git，构建、测试、演示和复盘均不依赖它们。

## 环境与安装

要求 Node.js >= 20（已在 Node 26 验证）与 npm。

```bash
npm ci
npm run build
npm test
```

`npm test` 会编译严格模式 TypeScript 并运行 Node 内置测试；若本机有 Chromium，还会执行真实浏览器只读复盘验收（无 Chromium 时该用例跳过）。

## 运行两轮演示

```bash
npm run demo
```

演示会：

1. 标明合成裁判数据来源，并生成连续执行的演示存档 `.runtime/demo/official`（H+0 → H+4 → H+8）。
2. 另建 `.runtime/demo/resume`，先执行 H+0 → H+4，再由**新子进程**（`dist/src/demo/continue-round.js`）读取 H+4 正式存档续推到 H+8。
3. 比对连续执行与新进程恢复的最终正式状态摘要、两条独立历史记录与历史摘要；输出通过结果与演示存档路径。

运行示例（当前样例输出）：

```text
DashToFulda 两轮合成演示（合成裁判数据，非真实战斗规则）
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

## 战役推演工作台

状态栏区分当前战局和历史复盘。点击 3A、3B、3C 可跳到对应的已发布记录。点击「返回当前战局」回到本次加载的最新正式节点。兵力与机场窗口支持按名称、代号或 ID 搜索。决策席位、兵力清单与地图共用单位档案，点击指挥部直接查看驻地、直属兵力、配属部队和建制下级。

这一版只读。决策席位根据冻结记录显示 DM 确认和 GM 签署摘要核对结果。记录未保留 GA 起草者，页面不推断身份或实时进度。

编制组件可监听 `window` 上的 `campaign:selection` 事件，读取 `detail.hour` 和 `detail.nodeId`，取消选择或选中机场时节点标识为空。组件发出 `campaign:locate` 事件时使用相同字段，地图只响应当前所选时刻且已有部署实体的节点。

德国战区共用一张地图。用滚轮连续缩放，拖动平移，复位回到战区范围。兵牌按屏幕间距合并同方邻近单位，点击堆叠数字查看成员并定位。师、旅、团、营分别标为 XX、X、III、II。带旗杆的 HQ 是指挥部，可查看驻地、直属人员和当前配属。六处驻地、级别及人员为演示设定。点击单兵牌查看现有人数、装备、标准模板和累计损失。窗口可拖动标题栏、调整大小或关闭。

「推演日志」随时间线切换，展示已发布回合的 3A、3B、3C 记录、资源核算和终局判定。制空结论、位移、交战损失和机场损伤来自合成裁定。引擎核对时间窗和份额，按期初机场系数折算架次，核销损失和修复。失败及未签署试算仍留在本地诊断日志，页面不展示私令。

判胜暂按存活地面单位从德国境内移动至境外计算。以本轮最早的移动结束时刻决定胜方，双方同时抵达记平局。只有起点和终点，无法识别途中短暂出境。使用现代国界，适用于本游戏约定。全国底图与边界的数据来源见[地图说明](docs/germany-overview.md)。

## 目录与职责

| 路径 | 内容 |
|---|---|
| `src/logging/` | 结构化日志白名单、脱敏、单条上限与轮转文件 sink（见 [日志说明](docs/logging.md)） |
| `src/formations/` | 实编/可选模板/直属数量汇总、重复与循环校验、临时指挥配属 |
| `src/orders/` | GA 候选、DM 确认、六席冻结与不可变原令 |
| `src/simulation/` | 3A/3B/3C 分阶段试算、设施跨轮状态、GM 签署与稳定摘要 |
| `src/storage/` | 原子写入、稳定摘要、按轮历史与独立状态快照、幂等提交与中断恢复 |
| `src/terrain/` | 富尔达局部离线栅格加载、Web Mercator 配准与点查 |
| `src/review/` | 只读时间线、相邻节点变化摘要与复盘投影 |
| `src/viewer/` | 本机只读 HTTP 服务与静态页面 |
| `src/demo/`、`src/scenario/` | 合成两轮演示、新进程续推子程序与样例加载 |
| `assets/scenario/`、`assets/samples/` | 独立 JSON 合成场景、编制样例 |
| `assets/terrain/` | 富尔达局部 320×256 高程/坡度样例与来源许可元数据（见 [地形样例](docs/terrain-sample.md)） |
| `docs/` | 调查文档、日志/编制样例/地形/浏览器验收说明 |
| `openspec/` | 规范与 `bootstrap-campaign-core` 变更 |

## 运行产物与日志

- 运行产物、演示存档、日志与构建输出均写入 `.runtime/`、`dist/`、`node_modules/`，已在 `.gitignore` 中忽略。
- 日志为 JSON 行，默认每份 1 MiB、含当前文件保留 3 份、单条记录上限 4096 UTF-8 字节，可通过 `RotatingFileSink` 配置。演示日志位于 `.runtime/logs/`；设置 `DASHTOFULDA_LOG_DEBUG=1` 可打开白名单内的逐单位调试字段。字段与脱敏规则见 [日志说明](docs/logging.md)。
- 快照只保存当前恢复所需状态，不嵌入历轮历史、地图/地形资源或私令说明；历史按轮独立存放。提交中断时只加载上一正式指针，恢复结果记入 `store.recovered` 日志。

## 数据与规范

- [初期调查与复用范围](docs/initial-research.md)
- [旧版战役数据字典](docs/legacy-data-model.md) 与 [回合流程](docs/turn-workflow.md)
- [编制样例字段说明](docs/formation-sample.md)、[地形样例与配准](docs/terrain-sample.md)、[日志说明](docs/logging.md)
- 主规范位于 `openspec/specs/`；本里程碑变更位于 `openspec/changes/bootstrap-campaign-core/`。可用 `openspec validate --all --strict` 检查规范格式。
