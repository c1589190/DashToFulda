# 只读复盘浏览器验收记录

- 验收方式：`tests/integration/browser-acceptance.test.ts` 启动本地只读复盘服务并用 headless Chromium（Chromium 159，`--headless=new --no-sandbox`）实际打开页面、点击时间线节点与地图像元。
- 数据前提：先由合成裁判输入连续执行 H+0 → H+4 → H+8，生成正式存档；页面默认选中最新节点 H+8。

## 离线图层

地图使用局部高程晕渲。机场和兵牌来自当前节点，机场标记显示状态，附近兵牌移开后用引线连接实际位置。自动化验收逐项关闭并还原地形、道路、河流、地名、机场和兵牌，比较画布像素。

`node scripts/extract-viewer-layers.mjs` 从本地旧包裁切并配准到 `assets/terrain/metadata.json` 的栅格。输出 `assets/viewer/layers.json`，复盘时无需旧包。

- 44 段道路来自 [1980 年欧洲核心路网](https://doi.org/10.7910/DVN/INFPSE)，Condeço-Melhorado、Christidis、Dijkstra，CC0 1.0。橙色为高速公路。
- 157 段河流来自 [HydroRIVERS v1.0 Europe](https://www.hydrosheds.org/products/hydrorivers)，HydroSHEDS 现代水系参考，按河流等级绘制。

## 切换节点记录

| 操作 | 当前正式时间 | 选中时刻 | 页面核对结果 |
|---|---|---|---|
| 初始加载 | H+8 | H+8 | 时间线只有已发布节点 H+0/H+4/H+8；图例与分层设色底图渲染成功 |
| 点击 H+4 | H+8 | H+4 | 11 ACR 移位至 `9.71, 50.61`，损失 6 人、1 辆步战车。富尔达机场受损，修复时间变为 12 小时。11 ACR 现有 134 人 |
| 点击 H+0 | H+8 | H+0 | 显示初始态。11 ACR 有 140 人 |
| 点击 H+8 | H+8 | H+8 | 11 ACR 损失 8 人，余 126 人。韦拉和北德机场受损，富尔达机场修复时间从 12 小时减至 8 小时 |

所有切换过程中“当前正式时间”始终显示 H+8，未被历史浏览改写。

## 地形点查与只读核对

- 点击地图核验点“富达市中心附近”（局部像元 `col=160,row=129`），页面本地读取二进制栅格并显示：高程 `261` 米、坡度 `1.66°`（原始值 `166`），与 `assets/terrain/metadata.json` 核验点一致。
- 页面请求只有本地静态文件、`/api/projection` 与 `/api/terrain/*.bin`；无外部网络资源。
- 页面 DOM 与投影中未出现 `PRIVATE_ORDER`、`PRIVATE_GUIDANCE`、`frozenOrders`、`refereeInput` 等私令或候选内容；`POST`/`DELETE` 返回 405，存档路径 404。
- 浏览前后对演示存档目录全部 6 个文件做 SHA-256 清单比较，文件列表与每个文件的摘要完全一致（清单摘要 `1cc90e177ab2dedd6ea74e0d646134639b2d1da221c7d02f13c18bc4f7bed6e6` 前后相同）；页面与 API 仅调用只读加载，不写日志、快照或指针。
- 自动化覆盖：`tests/integration/viewer.test.ts`（API、点查、投影与存档摘要比对）与 `tests/integration/browser-acceptance.test.ts`（真实浏览器切换、点查、DOM 核对）。
