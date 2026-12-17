# bootstrap-campaign-core 验收报告

- 验收日期：2026-12-17
- 环境：Linux，Node.js v26.13.1，npm 10.9.9，Chromium 159（headless）
- 验收范围：`bootstrap-campaign-core` 全部 16 项任务及 `AGENTS.md` 交付检查

## 独立安装、构建与测试

| 检查 | 结果 |
|---|---|
| `npm ci` | 通过（按 `package-lock.json` 安装 4 个开发依赖） |
| `npm run build` | 通过（严格模式 TypeScript） |
| `npm test` | 通过：25 项测试，25 通过，0 失败；含 headless Chromium 浏览器验收 |
| `npm run demo` | 通过：连续执行与新进程从 H+4 恢复至 H+8 的最终状态摘要一致，均为 2 条独立历史记录 |
| `npm run viewer` | 通过：打印 `http://127.0.0.1:4199/`；`/api/projection` 返回 `fulda-synthetic-1980 H+8 3` 节点 |
| `openspec validate --all --strict` | 通过：4 项（1 change + 3 specs），0 失败 |
| 无 `old/` 的干净副本复验 | 通过：`npm ci`、构建、25 项测试、演示、只读复盘与 OpenSpec 严格校验全部通过 |

## 浏览器只读验收

按 `docs/viewer-acceptance.md` 在真实 Chromium 中依次切换 H+4、H+0、H+8：当前正式时间始终保持 H+8；H+0 显示初始态 `P140`，H+4 显示 `P134` 及移位/损失/机场变化，H+8 显示 `P126` 及修复与新增损伤；点查“富达市中心附近”显示 `261` 米、`1.66°`；DOM 无私令/私有说明标记；浏览前后 6 个存档文件清单摘要一致，无写盘；POST/DELETE 返回 405，未知存档路径 404。

## `AGENTS.md` 交付检查

- 最长手写文件：`assets/viewer/app.js` 298 行；最长 TypeScript 源码 `src/storage/campaign-store.ts` 288 行；所有源码与测试文件均低于 300 行提示线。
- 最大新增文件：`assets/terrain/fulda-elevation-i16.bin` 与 `assets/terrain/fulda-slope-u16.bin` 各 163,840 字节（320×256 原分辨率局部样例）；其次 `package-lock.json` 13,287 字节。无异常体积增长。
- 日志保留：演示后 `.runtime/logs/` 为 `demo.log` 16,544 字节、`demo-continue.log` 5,386 字节；默认每文件上限 1 MiB、含当前文件最多 3 份、单条 4096 字节；全部 JSON 行可解析，未出现私令/凭据/私有说明标记。
- 运行产物：`.runtime/`（含演示存档与日志）、`dist/`、`node_modules/`、`old/` 均由 `.gitignore` 忽略并经 `git check-ignore` 核对；`git status --short` 只显示预期的新增源码、测试、样例、文档与配置。
