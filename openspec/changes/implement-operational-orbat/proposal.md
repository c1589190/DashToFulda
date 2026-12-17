# Proposal

## Why

当前编制资产只有一个师级单位节点和少量直属人员装备，无法表达真实战役所需的军、师、旅、团、营、连、排组织关系，也没有把永久编制、临时指挥、独立部署和地图显示分离开。随着主工作台和地图继续扩展，需要先建立可验证、可互操作、可历史恢复的编制与部署底座，并提供可交互的图形化编制图。

## What Changes

- 扩展 `FormationDocument` 为兼容旧版字段的多体系多层编制模型，支持任意深度、装备目录稳定标识、模板实例化、子树克隆、节点增删改挂接、标准与实际对照、未知/估算/歧义数量语义。
- 新增独立部署体系：整师集中部署、旅/营/连/排独立部署、多级嵌套部署、归建、指挥部直属与下辖区分、临时指挥配属校验。部署与永久编制通过稳定 ID 关联，兵力汇总对独立部署去重。
- 统一人员装备损失与编制的权威来源：损失按已知节点直属或部署级未分配汇总记账，禁止虚构下级分配，禁止负库存；试算失败和重复提交不污染正式状态。
- 新增编制互操作模块：支持原生格式、裸编制树、`mil-org`、`mil-bundle` 导入导出、稳定 ID 映射、装备目录与证据状态保留、明确的丢失报告和往返测试。
- 新增美军装甲师风格的完整师级合成验收样例（细化到排），使用独立装备目录与模板生成，明确标记 `synthetic`/`estimate`，不冒充 1980 年历史实数。
- 新增可嵌入的交互式 ORBAT 组件与独立验收页面：SVG 军事编制图、milsymbol 军事符号、平移缩放、展开折叠、适应窗口、搜索定位、选中回调、地图定位回调、详情查看与 SVG 导出。
- 新增内容寻址的外部编制资源存储与快照引用，避免大型编制与静态模板/装备目录逐轮重复内嵌；旧存档可继续读取。
- 新增 `docs/orbat-integration.md` 集成文档、性能测量脚本和真实 Chromium 浏览器验收测试。

## Capabilities

### New Capabilities

- `military-formation`：多层级军事编制树、装备目录、模板与节点操作。
- `operational-deployment`：独立部署实体、指挥部、临时指挥配属、损失权威账本与地图查询接口。
- `orbat-visualization`：军事符号渲染、交互式编制图组件、独立验收页与性能验收。
- `orbat-interoperability`：Army_Editor 兼容格式导入导出、ID 映射、丢失报告与往返一致性。

### Modified Capabilities

无。现有 `bootstrap-campaign-core` 行为保持兼容，旧规范不修改。

## Impact

新增 `src/deployment/`、`src/orbat/`、`assets/orbat/`、`assets/viewer/orbat/` 及对应测试、文档与脚本。最小修改 `src/formations/`、`src/model/`、`src/simulation/`、`src/storage/`、`src/review/`、`src/scenario/` 与 `package.json`，保持既有六席、冻结、试算、签署、历史与只读复盘能力。新增运行时依赖 `milsymbol`（MIT）用于军事符号绘制。主工作台与地图文件不在本轮修改范围，接入需求写入集成文档。
