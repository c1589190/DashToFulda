# 富尔达局部离线地形样例

## 来源与许可

- 数据来源：**AWS Open Data Terrain Tiles / Mapzen Terrarium** 现代多源合成高程。旧项目 `atlas1980` 将其合成为 `metres.npy` 与派生的 Horn 坡度 `slope.npy`。
- 性质说明：该高程为现代公开数据，**不是 1980 年历史地形重建**；仅用于离线复盘底图、配准验证与点查演示。
- 许可与署名：遵循 Mapzen/AWS Terrain Tiles 各原始数据源许可与署名要求（包含公有领域及开放许可来源）；引用或转发时保留来源说明。样例仅用于本项目离线演示与研发验证。
- 源栅格保留：完整 4096×5376 源栅格保留在本地外部资产目录 `old/unpacked/woran_精简可运行包/woran/atlas1980/cache/`（`old/` 已排除出 Git，构建、测试、演示和 viewer 均不读取它）。源文件 SHA-256：
  - `metres.npy`: `bd76703840c327125677c45a7a5c14fa5f3b62dd7c0727981f783d3cbe0fa873`
  - `slope.npy`: `31ececaafb03f5da0d13c3ff4046403a39d659febe1e6790230748ffb4472d6c`
  - `grid.json`: `338033db4571d234386852157564f803e4a26afa2cfa9193b36072b33f7cef16`

## 配准与裁切

- 原始网格：Web Mercator（EPSG:3857）`z=9`，瓦片原点 `x=263, y=160`，全图 4096 列 × 5376 行；`n = 256 * 2^9 = 131072`。
- 全图像素配准：
  - `fullX = floor(n * (lon + 180) / 360)`
  - `fullY = floor(n * (1 - asinh(tan(lat)) / π) / 2)`
  - 像元中心经纬度按 `fullX + 0.5`、`fullY + 0.5` 反算。
- 裁切方法：按原分辨率裁取 `col=1570, row=3050, width=320, height=256`（非对称尺寸可发现行列互换），无重采样、无配准修改。局部原点像素为 `originPixelX = 263*256+1570 = 68898`、`originPixelY = 160*256+3050 = 44010`。
- 样例经纬度范围：西 `9.2340088`、东 `10.112915`、南 `50.3279297`、北 `50.7746817`。
- 高程编码：`int16le`，单位米，无数据 `-32768`；坡度编码：`uint16le`，单位百分之一度（`scale: 0.01`），无数据 `65535`。

## 仓库内离线文件

| 文件 | 说明 | SHA-256 |
|---|---|---|
| `assets/terrain/fulda-elevation-i16.bin` | 320×256 高程，160 KiB | `56db0aea9b04bec938064e7f276a2ea12eaa7300c5523e68a51d669d792bb9eb` |
| `assets/terrain/fulda-slope-u16.bin` | 320×256 坡度，160 KiB | `fa542350a61c6248608b7c56d02851c578e9fce7f4a943a2ef7ab4d8728466bc` |
| `assets/terrain/metadata.json` | 来源、许可、配准、裁切、图例色带与核验点 | — |

`metadata.json` 记录 10 个核验点，包含四角、北边界不对称点、西边界中段、富尔达市中心附近及若干非对称点位。测试会核对每点高程与坡度、经纬度反查同一像元、越界与无数据返回明确错误（`OUT_OF_BOUNDS` / `NO_DATA`）而不以 0 代替。

## 重新提取

仅在维护者本地保留 `old/` 源栅格时可运行（构建与测试不依赖此步骤）：

```bash
node scripts/extract-fulda-terrain.mjs
```

脚本按上述裁切与配准生成两份二进制与 `metadata.json`，并记录源文件摘要。离线运行 `npm run viewer` 时只读取 `assets/terrain/`。
