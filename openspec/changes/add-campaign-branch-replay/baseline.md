# 实施基线（第 1 节）

记录时间：2026-12-24（实施前，工作区保留 `AGENTS.md`、`TODO.md` 与 `docs/` 既有未提交修改）。

## 现有测试基线

命令：`npm test`（先 `npm run build`，再执行 `scripts/run-tests.mjs`）

- 总计 349 项；通过 347；失败 2；跳过 0。
- 2 项失败均为既有浏览器用例（GUI 侧，任务书约定由原对话 Agent 负责，本轮不修改 `assets/viewer/`）：
  - `tests/integration/command-intent-browser.test.ts`：4.4 浏览器命令审阅等待 `#review .command-intent` 超时。
  - `tests/integration/command-workbench-lifecycle.test.ts`：等待 `#review.dataset.state === 'ready'` 超时。
- `npm run test:core`、`npm run test:scenario`、`npm run test:integration` 均包含在上述结果中；未出现其他失败或跳过。

命令：`openspec validate --all --strict`

- 26 项全部通过，0 失败（含本变更 `add-campaign-branch-replay`）。

## 相关能力现状

- 存储：`CurrentPointer`（schemaVersion 1）为线性 `statePath` + `historyPaths`；`RoundHistoryFile` 保存冻结原令、裁判输入、三阶段结果、事件、期末状态、签署、可选侦察发布与 R1 摘要；状态大对象外置为内容寻址资源。
- 收单：侦察与正式命令分两阶段，按席位确认、冻结摘要、审签与提交流程；`WorkStore` 以 `work/rounds/H###` 保存工作稿与试算。
- 裁判：传统路径由 `runTrial` 走 3A/3B/3C；R1 路径由 `runR1Trial` 校验规则版本/摘要、事件回放、骰子与裁定，缺少依据时抛 `NEEDS_RULING`。运行时 `runRoundTrial` 在试算前执行烈度校验，签署与提交分别绑定结果摘要。
- 授权：连接凭据映射为参与者与任职；`AuthContext` 按当前任职、席位与委托计算权限；撤权立即失效。
- 复盘：`loadPublishedChain` + `review/timeline.ts` 只投影正式线；只读服务不返回私令、裁判工作稿或候选。

## 合成历史样例（H+16 → H+20 → H+24）

由测试辅助模块 `tests/timeline-helpers.ts` 可重复构造，不依赖 `.runtime/` 或真实交接档：

- 期初 H+16：基于 `tests/fixtures` 合成剧本，固定 `red-1st-armor`、`blue-11acr` 为 30 人/10 辆坦克（编制直属一致），士气 `high`，空军基地正常；冻结命令覆盖全部启用席位并保存原令摘要。
- H+16→H+20：冻结命令摘要与期初余额记录在 `RoundHistoryFile.frozenOrders`；结算产生可核对的人员/装备扣减与损失账。
- H+20→H+24：读取 H+20 期末状态余额作为期初，冻结第二轮命令并提交；历史包含两轮签署与状态摘要。
- 样例同时提供传统裁判与 R1 规则版本参数，以及可选前置侦察版本，供第 2–6 节回归与双线验收复用。
