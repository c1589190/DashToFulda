# 中欧战区离线地图 v1

## 使用与交付

克隆仓库后运行 `npm run viewer` 即可加载 `assets/atlas/` 下的完整地图。工作台优先使用 `listenViewerServer({saveDir, atlasDir})` 显式指定的目录，其次使用本地生成的 `.runtime/atlas/manifest.json` 所在目录，最后使用仓库地图。两处都缺包时保留富尔达样例并提示范围。

仅维护者重建需要只读交接包、Python 3.10+、NumPy 和支持 WebP 的 Pillow。从项目根目录运行，重建时先停用读取该目录的服务。

```sh
python3 scripts/build-atlas.py
npm run build
node --test dist/tests/atlas.test.js dist/tests/integration/browser-acceptance.test.js
node scripts/check-atlas.mjs
```

转换器只读取指定地理文件，按固定字段生成静态设施。JS 赋值按 JSON 解包，地名表只读字面量。未执行旧代码，未转入会话、私令、人员、用户单位、备注、状态、维修和库存。普通构建、测试及运行均不访问 `old/`。生成包约 72 MiB，共 445 个文件，最大块约 864 KiB。仓库保存地图资产，截图与本地重建产物继续由 Git 忽略。来源摘要和输出 SHA-256 见清单，逐层署名、年代、可信度和许可见 [atlas-sources.json](../scripts/atlas-sources.json)。剧本铁路、地名、设施及欧委会建成区资料的再分发授权尚未核实。历史边界由 Schvitz 等（2022）的 CShapes 2.0 数据裁切、投影并概化，按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 提供。森林图层使用 Winkler 等的 [HILDA+](https://doi.org/10.1594/PANGAEA.921846) 分类数据，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 署名。

### 河网来源和使用条款

河网由 HydroRIVERS Europe v1.0 裁切、投影和分块生成。使用和分发其中的 HydroSHEDS 数据须遵守 [HydroSHEDS v1 许可协议](https://data.hydrosheds.org/file/technical-documentation/HydroSHEDS_TechDoc_v1_4.pdf#page=24) 的全部条款，包括使用范围、再分发条件、署名、免责和责任限制。引用 Lehner, B. & Grill, G. (2013), *Global river hydrography and network routing*, Hydrological Processes 27(15), 2171–2186.

This product DashToFulda incorporates data from the HydroSHEDS version 1 database which is © World Wildlife Fund, Inc. (2006–2022) and has been used herein under license. WWF has not evaluated the data as altered and incorporated within DashToFulda, and therefore gives no warranty regarding its accuracy, completeness, currency or suitability for any particular purpose. Portions of the HydroSHEDS v1 database incorporate data which are the intellectual property rights of © USGS (2006–2008), NASA (2000–2005), ESRI (1992–1998), CIAT (2004–2006), UNEP-WCMC (1993), WWF (2004), Commonwealth of Australia (2007), and Her Royal Majesty and the British Crown and are used under license. The HydroSHEDS v1 database and more information are available at https://www.hydrosheds.org.

## 配准及数据含义

Web Mercator z9，世界宽 131072，全图原点 `(263×256,160×256)`。列向东，行向南。全图 4096 × 5376，约 4.921875°–16.171875°E、46.55886°–55.77657°N。西北含，东南不含。投影后取整向下，反查取像元中心。分 8 × 11 块，每块 512 × 512，末行高 256。各数值块按小端顺序存放有符号米、无符号百分之一度及两层 8 位透明度。服务按需解压并保留最近 8 块。

| 图层 | 转换与边界 |
|---|---|
| 地形 | 现代 Terrarium 合成高程与 Horn 坡度。海域可能有负值。高程 -32768 和坡度 65535 表示缺测 |
| 森林 | HILDA+ 1980 重建，以森林显示掩膜判断。透明区只能说明没有森林标记，无法区分海面、缺测和其他类别 |
| 建成区 | GHSL 1980 重建。`builtIntensity` 为显示强度 0–230，旧缓存采用非线性映射，不能当面积百分比 |
| 道路与河流 | 7,996 段核心道路，其中 4,236 段支路。35,283 段现代河网，其中 26,310 段溪流。HydroRIVERS 的分级按实际要素 kind，旧 sources.json 的 minor 与 river 计数与要素不一致 |
| 水面 | Natural Earth 41 个湖面、3 个海面。EU-Hydro 区域裁片 7,175 个要素，拆为 7,382 个多边形。精细水面和线网受源数据范围限制，外缘未补造要素 |
| 铁路和地名 | 408 条图面提取路径，原 3200 × 4268 缩放至 4000 × 5334 棋盘后以 `affine_quad.json` 二次多项式转换控制点。87 个去重地名优先采用 atlas1980 经纬度，再补剧本与原工作台标注。图面位置有误差，铁路仅供制图 |
| 边界 | CShapes 1980-01-01 两德及周边边界。现代德国判胜界单独开关，规则沿用原文件 |
| 设施 | 1,079 座桥均保留 `origin=inferred`、稳定编号、等级、道路与河流引用。没有将旧版 734 个交点另行累加。机场 92 座，72 座上图，9 座有坐标但原表 `map=false`，11 座占位坐标转为 null。另有 13 座仓库。设施按棋盘原点转换，不合并战局中的机场状态 |

## 只读接口

- `GET /api/atlas` 返回版本、网格、分块尺寸、数量和署名。缺包返回 `null`。
- `GET /api/atlas/point?col=1730&row=3179` 或 `?lon=9.677&lat=50.555` 二选一。返回 `ok`、全图列行、中心经纬度、`elevationMeters`、`slopeHundredthsDegree`、`slopeDegrees`、`forest`、`builtIntensity`。错误码为 `INVALID_COORDINATE`、`OUT_OF_BOUNDS`、`NO_DATA` 或 `BLOCK_UNAVAILABLE`。TypeScript 入口为 `src/terrain/index.ts` 的 `TheaterAtlas.queryPixel` 和 `queryLonLat`。原 `/api/terrain/point` 继续使用裁片坐标。
- `GET /api/atlas/index.gz` 透明 gzip 传输 JSON，含 `towns`、`sites` 和 `overview`。设施点为经纬度对或 null。`GET /api/atlas/vector-3_6.gz` 返回该块的 `[种类,种类内编号,全图像素SVG路径,属性]` 记录。跨块路径用种类和编号去重。客户端按所属块裁剪。道路保留 fid，河网保留源 id。坐标系与动态兵牌一致。

## 显示与实测

全图使用半分辨率概览。每个源像素达到 0.75 CSS 像素后按视口加载原分辨率晕渲、森林、建成区和矢量。静态机场与仓库从 0.4 开始显示，推断桥从 1.6 开始显示。点选菱形可查推断编号。每个画布最多 6 个并发资源请求，视口外请求取消，缓存保留当前视口及近期资源，目标上限 60 项，超大视口优先保证当前显示。图层关闭和时间线切换不写盘。

本机 Chromium 无头模式，780 × 341 画布，三地同为 1.579 CSS 像素／源像素。脚本对比开关前后图像，截图写入 `.runtime/atlas-{fulda,hannover,munich}.png`。临时部署目录未放入旧包。以下为该次运行的选点读数和本机计时，加载时间从复位缩放至点查和可见块就绪，滚轮每处采样 20 次。

| 视口 | 全图像元 | 高程 | 坡度 | 可见块 | 加载 | 滚轮帧间隔 P95 |
|---|---|---|---|---|---|---|
| 富尔达 | 1730,3164 | 289 m | 3.56° | 4 | 122 ms | 17.1 ms |
| 汉诺威 | 1745,2105 | 59 m | 0.34° | 4 | 146 ms | 17.2 ms |
| 慕尼黑 | 2411,4526 | 527 m | 0.60° | 4 | 141 ms | 17.1 ms |

三地道路、水系、铁路、地名、森林和建成区开关均改变画布。另行放大点中推断桥，连续 5 次拖动共 1350 像素，含事件派发与等待图块就绪共 680 ms。移走地图包后仍通过样例浏览器回归。维护时将 22,020,096 个像元四个通道和旧缓存逐字节核对一致，本次源高程与坡度没有缺测。自动测试另覆盖 88 块的四角、10 个样例核验点和合成缺测、坏块及越界。
