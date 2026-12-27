# 第三方组件与数据来源

[GPL-3.0-or-later](LICENSE) 适用于本项目原创程序代码和工具脚本。下列索引帮助打包者查找各项材料的来源、署名与许可。分发时保留随组件提供的版权声明、许可证全文和适用的署名。

## 程序依赖

| 直接运行依赖 | 用途 | 许可证 |
| --- | --- | --- |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | MCP 服务与传输 | MIT |
| [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) | 服务端分席图像渲染，含按平台安装的原生组件 | MIT，打包时保留组件及所含 Skia 等的许可声明 |
| [milsymbol](https://github.com/spatialillusions/milsymbol) | 编制军标 | MIT |
| [Zod](https://github.com/colinhacks/zod) | 输入与配置校验 | MIT |

实际安装版本及间接依赖见 [package-lock.json](package-lock.json)。分发打包产物前按包含的组件核对各自许可。

## 地图、剧本与资料

- **历史边界**：Schvitz 等（2022），CShapes 2.0。项目进行了裁切、投影与概化，适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。
- **森林图层**：Winkler 等，[HILDA+](https://doi.org/10.1594/PANGAEA.921846)，适用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- **其他战区图层及地形**：逐层来源、处理方式及许可见[地图来源清单](scripts/atlas-sources.json)、[战区地图](docs/theater-atlas.md)和[地形样例](docs/terrain-sample.md)。
- **剧本、编制、装备及研究资料**：参见[初期调查](docs/initial-research.md)、[剧本迁移](docs/legacy-scenario-migration.md)及[编制资料目录](assets/legacy/README.md)。再分发前逐项核实权属与授权范围。

[地图说明](docs/theater-atlas.md)列出的铁路、地名、设施及欧委会建成区等资料仍有再分发授权待核实。制作公开发行包时，应先取得所需许可，或排除相应材料。代码许可证与地图的非商业、署名及相同方式共享条件分别适用。
