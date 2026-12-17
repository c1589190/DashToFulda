# 德国全图与判胜

全国概览沿用 `atlas1980/cache/grid.json` 的 Web Mercator 网格。原始高程覆盖中欧，预览以 1024 × 1344 像素分层设色。道路取自 1980 年欧洲核心路网，显示高速及主要道路。河流采用 HydroRIVERS 现代水系的四级及以上河段。局部图继续使用原始高程和坡度，详见[局部地形说明](terrain-sample.md)与[路网和水系来源](viewer-acceptance.md)。全国图上的方框标出富尔达局部范围，红蓝方块表示兵牌，圆点表示机场。

现代德国国界采用 [Natural Earth 1:10m Admin 0 Countries](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_0_countries.geojson) 的德国多边形，含岛屿。Natural Earth 为公有领域制图数据，线位经过概化。游戏使用同一几何文件显示边界并判断端点归属。该数据只用于游戏。

重建概览需要原始交接包、Python、NumPy、Pillow 以及上述国家边界文件。项目根目录执行 `python3 scripts/build-overview.py /path/to/ne_10m_admin_0_countries.geojson`。常规运行直接读取 `assets/viewer/` 下的三幅 WebP 和 `germany.json`。

## 判胜口径

每轮对已核准的地面移动逐项检查。单位起点在德国境内、终点在境外且轮末人数大于零时，记为越境。按移动结束小时最早者判胜，同时到达的双方判平。结果随候选状态一同签署提交。终局保留完整四小时结算和复盘，拒绝继续下一轮。位移仅记录端点，因此无法断言真实出境分钟或途中出境再返回的情况。

## 复盘依据

日志按正式历史的阶段结果生成。架次折算取整、支援份额核销、设施变化和胜负检查可对照相邻节点。合成剧本已经提供双方制空结论和战损数值，当前没有模型解释或掷骰记录。编制窗口按选中时刻读取实际余额，标准数取对应模板。六席均可点击，指挥部没有地理驻地记录。
