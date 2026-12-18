import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { listenOrbatViewerServer } from "../src/orbat/viewer-server.js";
import { findChromium, launchChromium } from "./browser-helpers.js";

const assetsDir = resolve(process.cwd(), "assets");

test("C3/C4 真实 Chromium 验收：完整师编制图交互、回调、SVG 导出、离线性与无 JS 错误", async (t) => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") {
    t.skip("Chromium 或 WebSocket 不可用，跳过编制图浏览器验收");
    return;
  }
  const running = await listenOrbatViewerServer({ assetsDir, port: 0 });
  t.after(() => running.close());
  const browser = await launchChromium(executable);
  try {
    await browser.evaluate(`location.href = ${JSON.stringify(running.url)}`);
    await browser.waitFor(
      "window.__orbatApp && window.__orbatApp.view && window.__orbatApp.data && document.querySelectorAll('.orbat-node').length > 0",
    );
    const initial = await browser.evaluate<{
      errors: string[];
      nodes: string[];
      status: string;
      notice: string;
      details: string;
      external: string[];
      total: number;
      layout: { width: number; height: number };
    }>(`(() => {
      const app = window.__orbatApp;
      const state = app.view.getState();
      return {
        errors: window.__orbatErrors,
        nodes: state.visibleNodeIds,
        status: document.getElementById('view-status').textContent,
        notice: document.getElementById('notice').textContent,
        details: document.getElementById('details').innerText,
        external: performance.getEntriesByType('resource').map((e) => e.name)
          .filter((name) => !name.startsWith(location.origin) && !name.startsWith('data:') && !name.startsWith('blob:')),
        total: Object.keys(app.data.nodes).length,
        layout: state.layoutSize,
      };
    })()`);
    assert.deepEqual(initial.errors, []);
    assert.equal(initial.total, 426);
    assert.equal(initial.notice.includes("合成"), true);
    assert.equal(initial.nodes.includes("us-3ad"), true);
    assert.equal(initial.nodes.includes("us-3ad-1bde"), true);
    assert.equal(initial.nodes.includes("us-3ad-1bde-1bn"), false);
    assert.ok(initial.layout.width > 0 && initial.layout.height > 0);
    assert.match(initial.status, /可见 \d+ \/ 总 426/);
    assert.match(initial.details, /第3装甲师（合成验收样例）/);
    assert.match(initial.details, /本级直属[\s\S]*人员 24/);
    assert.match(initial.details, /永久建制汇总[\s\S]*人员 6704/);
    assert.match(initial.details, /当前作战兵力[\s\S]*人员 5048/);
    assert.match(initial.details, /标准编制对照[\s\S]*标准人员 6704/);
    assert.deepEqual(initial.external, []);

    // 逐级展开到排：营、连、排。
    const levels = await browser.evaluate<Record<string, { count: number; hasBn: boolean; hasCo: boolean; hasPlatoon: boolean }>>(`(() => {
      const app = window.__orbatApp;
      const result = {};
      for (const level of ['battalion', 'company', 'platoon']) {
        document.querySelector('[data-level="' + level + '"]').click();
        const ids = app.view.getState().visibleNodeIds;
        result[level] = {
          count: ids.length,
          hasBn: ids.includes('us-3ad-1bde-1bn'),
          hasCo: ids.includes('us-3ad-1bde-1bn-a'),
          hasPlatoon: ids.includes('us-3ad-1bde-1bn-a-2'),
        };
      }
      return result;
    })()`);
    assert.equal(levels.battalion.hasBn, true);
    assert.equal(levels.battalion.hasCo, false);
    assert.equal(levels.company.hasBn, true);
    assert.equal(levels.company.hasCo, true);
    assert.equal(levels.company.hasPlatoon, false);
    assert.equal(levels.platoon.count, 426);
    assert.equal(levels.platoon.hasCo, true);
    assert.equal(levels.platoon.hasPlatoon, true);

    // 适应窗口后整图位于容器内。
    const fitCheck = await browser.evaluate<any>(`(() => {
      document.getElementById('fit').click();
      const app = window.__orbatApp;
      const state = app.view.getState();
      const host = document.getElementById('orbat-view');
      const rect = host.getBoundingClientRect();
      return {
        k: state.transform.k, x: state.transform.x, y: state.transform.y,
        width: state.layoutSize.width, height: state.layoutSize.height,
        hostWidth: rect.width, hostHeight: rect.height,
        visible: state.visibleNodeIds.length,
      };
    })()`);
    assert.equal(fitCheck.visible, 426);
    assert.ok(fitCheck.k > 0 && fitCheck.k <= 1);
    assert.ok(fitCheck.x >= -1 && fitCheck.y >= -1);
    assert.ok(fitCheck.width * fitCheck.k <= fitCheck.hostWidth + 2);
    assert.ok(fitCheck.height * fitCheck.k <= fitCheck.hostHeight + 2);

    // 全部折叠 -> 根节点点击展开 -> 再折叠/展开指定节点。
    const collapseExpand = await browser.evaluate<any>(`(() => {
      const app = window.__orbatApp;
      const result = {};
      document.getElementById('collapse-all').click();
      result.collapsedAll = app.view.getState().visibleNodeIds.slice();
      const root = app.view.getState().collapsedIds.includes('us-3ad');
      result.rootCollapsed = root;
      const click = (selector) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error('missing ' + selector);
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      };
      click('.orbat-node[data-node-id="us-3ad"] [data-action="toggle"]');
      result.afterRootExpand = app.view.getState().visibleNodeIds;
      click('.orbat-node[data-node-id="us-3ad-1bde"] [data-action="toggle"]');
      result.afterBdeExpandHasBn = app.view.getState().visibleNodeIds.includes('us-3ad-1bde-1bn');
      click('.orbat-node[data-node-id="us-3ad-1bde"] [data-action="toggle"]');
      result.afterBdeCollapseHasBn = app.view.getState().visibleNodeIds.includes('us-3ad-1bde-1bn');
      click('.orbat-node[data-node-id="us-3ad-1bde"] [data-action="toggle"]');
      result.afterBdeReexpandHasBn = app.view.getState().visibleNodeIds.includes('us-3ad-1bde-1bn');
      return result;
    })()`);
    assert.deepEqual(collapseExpand.collapsedAll, ["us-3ad"]);
    assert.equal(collapseExpand.rootCollapsed, true);
    assert.equal(collapseExpand.afterRootExpand.includes("us-3ad-1bde"), true);
    assert.equal(collapseExpand.afterRootExpand.includes("us-3ad-1bde-1bn"), false);
    assert.equal(collapseExpand.afterBdeExpandHasBn, true);
    assert.equal(collapseExpand.afterBdeCollapseHasBn, false);
    assert.equal(collapseExpand.afterBdeReexpandHasBn, true);

    // 滚轮缩放以指针为锚点，拖动平移不误触发选择。
    const panZoom = await browser.evaluate<any>(`(() => {
      const app = window.__orbatApp;
      const svg = document.querySelector('.orbat-canvas');
      const rect = svg.getBoundingClientRect();
      const before = app.view.getState().transform;
      const clientX = Math.round(rect.left + rect.width * 0.4);
      const clientY = Math.round(rect.top + rect.height * 0.4);
      svg.dispatchEvent(new WheelEvent('wheel', { clientX, clientY, deltaY: -160, bubbles: true, cancelable: true }));
      const afterWheel = app.view.getState().transform;
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const anchorBefore = [(mx - before.x) / before.k, (my - before.y) / before.k];
      const anchorAfter = [(mx - afterWheel.x) / afterWheel.k, (my - afterWheel.y) / afterWheel.k];
      const selectedBefore = app.view.getState().selectedId;
      svg.dispatchEvent(new PointerEvent('pointerdown', { clientX: 200, clientY: 200, button: 0, pointerId: 7, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 260, clientY: 240, pointerId: 7, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 260, clientY: 240, pointerId: 7, bubbles: true }));
      const afterPan = app.view.getState().transform;
      return {
        before, afterWheel, afterPan,
        anchorError: Math.hypot(anchorBefore[0] - anchorAfter[0], anchorBefore[1] - anchorAfter[1]),
        selectedBefore, selectedAfter: app.view.getState().selectedId,
      };
    })()`);
    assert.ok(panZoom.afterWheel.k > panZoom.before.k);
    assert.ok(panZoom.anchorError < 1e-6);
    assert.ok(Math.abs(panZoom.afterPan.x - panZoom.afterWheel.x - 60) < 1e-6);
    assert.ok(Math.abs(panZoom.afterPan.y - panZoom.afterWheel.y - 40) < 1e-6);
    assert.equal(panZoom.selectedAfter, panZoom.selectedBefore);

    // 点击节点选中、详情数值、onSelect 回调。
    const selection = await browser.evaluate<any>(`(() => {
      const app = window.__orbatApp;
      document.querySelector('[data-level="platoon"]').click();
      document.getElementById('fit').click();
      const card = document.querySelector('.orbat-node[data-node-id="us-3ad-1bde-1bn-a"] .orbat-card');
      card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const node = app.data.nodes['us-3ad-1bde-1bn-a'];
      return {
        selectedId: app.selectedId,
        selectedCalls: app.selectCalls,
        attr: document.querySelector('.orbat-node[data-node-id="us-3ad-1bde-1bn-a"]').getAttribute('data-selected'),
        details: document.getElementById('details').innerText,
        node: { direct: node.direct.personnel.total, permanent: node.permanent.personnel.total, equipment: node.permanent.equipment['m1-tank'].total, standard: node.standard.personnel.total },
      };
    })()`);
    assert.equal(selection.selectedId, "us-3ad-1bde-1bn-a");
    assert.equal(selection.selectedCalls.includes("us-3ad-1bde-1bn-a"), true);
    assert.equal(selection.attr, "true");
    assert.match(selection.details, /A坦克连/);
    assert.match(selection.details, /本级直属[\s\S]*人员 0/);
    assert.match(selection.details, /永久建制汇总[\s\S]*人员 56/);
    assert.match(selection.details, /M1 艾布拉姆斯坦克/);
    assert.match(selection.details, /标准编制对照[\s\S]*标准人员 56/);
    assert.equal(selection.node.equipment, 14);

    // 搜索与定位：输入关键词、点击结果聚焦到目标节点并自动展开祖先。
    const search = await browser.evaluate<any>(`(() => {
      const app = window.__orbatApp;
      const input = document.getElementById('search-input');
      input.value = 'A坦克连';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const buttons = [...document.querySelectorAll('#search-results button')];
      const target = buttons.find((el) => el.dataset.nodeId === 'us-3ad-3bde-1bn-a');
      if (!target) return { found: buttons.length, ids: buttons.map((b) => b.dataset.nodeId) };
      target.click();
      const state = app.view.getState();
      return {
        found: buttons.length,
        selectedId: app.selectedId,
        visible: state.visibleNodeIds.includes('us-3ad-3bde-1bn-a'),
        details: document.getElementById('details').innerText,
      };
    })()`);
    assert.equal(search.found > 0, true);
    assert.equal(search.selectedId, "us-3ad-3bde-1bn-a");
    assert.equal(search.visible, true);
    assert.match(search.details, /A坦克连/);

    // 地图定位回调：点击兵牌定位按钮与工具栏按钮。
    const locate = await browser.evaluate<any>(`(() => {
      const app = window.__orbatApp;
      const nodeId = 'us-3ad-3bde-1bn-a';
      document.querySelector('.orbat-node[data-node-id="' + nodeId + '"] [data-action="locate"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      document.getElementById('locate-selected').click();
      return {
        calls: app.locateCalls,
        log: document.getElementById('locate-log').innerText,
        logItems: [...document.querySelectorAll('#locate-log li')].map((el) => el.dataset.nodeId),
      };
    })()`);
    assert.equal(locate.calls.length, 2);
    assert.deepEqual(locate.calls.map((item: { nodeId: string }) => item.nodeId), [
      "us-3ad-3bde-1bn-a",
      "us-3ad-3bde-1bn-a",
    ]);
    assert.equal(locate.logItems.includes("us-3ad-3bde-1bn-a"), true);
    assert.match(locate.log, /地图定位请求/);

    // SVG 导出：包含可见节点与兵牌，不含脚本或外部 URL。
    const exportResult = await browser.evaluate<any>(`(() => {
      const app = window.__orbatApp;
      document.getElementById('export-svg').click();
      const svg = app.lastExportSvg;
      return {
        length: svg.length,
        starts: svg.startsWith('<svg'),
        hasNode: svg.includes('data-node-id="us-3ad-3bde-1bn-a"'),
        hasSymbol: svg.includes('<path'),
        hasScript: svg.includes('<script'),
        external: (svg.match(/https?:\\/\\/(?!www\\.w3\\.org\\/2000\\/svg)[^"\\s)]+/g) || []),
        viewBox: svg.includes('viewBox="'),
        status: document.getElementById('view-status').textContent,
      };
    })()`);
    assert.equal(exportResult.starts, true);
    assert.equal(exportResult.hasNode, true);
    assert.equal(exportResult.hasSymbol, true);
    assert.equal(exportResult.hasScript, false);
    assert.equal(exportResult.viewBox, true);
    assert.deepEqual(exportResult.external, []);
    assert.match(exportResult.status, /已导出 SVG/);

    // 容器尺寸变化后重排/适配并保持无异常，销毁后资源释放。
    const resizeDestroy = await browser.evaluate<any>(`(async () => {
      const app = window.__orbatApp;
      const host = document.getElementById('orbat-view');
      const oldRect = host.getBoundingClientRect();
      host.style.height = '380px';
      host.style.width = '720px';
      host.style.flex = '0 0 380px';
      await new Promise((resolve) => setTimeout(resolve, 60));
      document.getElementById('fit').click();
      const resized = app.view.getState();
      const afterRect = host.getBoundingClientRect();
      app.view.destroy();
      app.view.destroy();
      return {
        oldHeight: oldRect.height,
        newHeight: afterRect.height,
        afterResizeK: resized.transform.k,
        destroyed: app.view.getState().destroyed,
        childCount: host.childElementCount,
        errors: window.__orbatErrors,
      };
    })()`);
    assert.equal(resizeDestroy.destroyed, true);
    assert.equal(resizeDestroy.childCount, 0);
    assert.deepEqual(resizeDestroy.errors, []);
    assert.equal(resizeDestroy.newHeight, 380);
    const resources = await browser.evaluate<string[]>(`performance.getEntriesByType('resource')
      .map((e) => e.name)
      .filter((name) => !name.startsWith(location.origin) && !name.startsWith('data:') && !name.startsWith('blob:'))`);
    assert.deepEqual(resources, []);
    assert.deepEqual(browser.getExceptions(), []);
  } finally {
    await browser.close();
  }
});
