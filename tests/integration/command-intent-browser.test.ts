import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { listenViewerServer } from "../../src/viewer/server.js";
import { findChromium, launchChromium } from "../browser-helpers.js";
import { hashFiles } from "../helpers.js";
import { TOKENS, openOrdersStage, seatToken, setupRuntime } from "../runtime-helpers.js";

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");

test("4.4 浏览器命令审阅：原话与格式化命令并排、预演/正式区分、版本错误与只读性", async (t) => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") {
    t.skip("Chromium 或 WebSocket 不可用，跳过真实浏览器验收");
    return;
  }
  const env = setupRuntime("command-intent-browser");
  const { service } = openOrdersStage(env);
  const host = service.authenticate(TOKENS.host);
  service.grantDelegation(host, {
    operationId: "browser-delegate-ga",
    delegateParticipantId: "ga-1",
    seats: ["blue:fulda", "blue:hq", "blue:northag"],
  });
  const ga = service.authenticate(TOKENS.ga);
  const dmHq = service.authenticate(env.tokens["blue:hq"]!);
  const created = await service.submitCommandIntent(ga, {
    operationId: "browser-blue-submit",
    stage: "orders",
    seat: "blue:fulda",
    originalText: "PRIVATE_BROWSER_ORIGINAL_V1 第11装甲骑兵团向西南机动",
    candidate: {
      id: "browser-blue-candidate",
      kind: "command",
      publicIntent: "redeploy",
      units: ["blue-11acr"],
      actions: [
        {
          actionId: "browser-move",
          type: "move",
          targetUnitIds: ["blue-11acr"],
          parameters: {
            to: { lon: 9.71, lat: 50.61 },
            route: [{ lon: 9.64, lat: 50.56 }, { lon: 9.71, lat: 50.61 }],
            baseSpeedKmPerHour: 40,
            terrain: "paved",
          },
        },
      ],
    },
  });
  const updated = await service.updateCommandIntent(ga, {
    operationId: "browser-blue-update",
    intentId: created.intentId,
    expectedVersion: 1,
    originalText: "PRIVATE_BROWSER_ORIGINAL_V2 第11装甲骑兵团向西南机动",
    candidate: {
      id: "browser-blue-candidate",
      kind: "command",
      publicIntent: "redeploy",
      units: ["blue-11acr"],
      actions: [
        {
          actionId: "browser-move",
          type: "move",
          targetUnitIds: ["blue-11acr"],
          parameters: {
            to: { lon: 9.71, lat: 50.61 },
            route: [{ lon: 9.64, lat: 50.56 }, { lon: 9.71, lat: 50.61 }],
            baseSpeedKmPerHour: 40,
            terrain: "paved",
          },
        },
      ],
    },
  });
  assert.equal(updated.version, 2);
  const hqIntent = await service.submitCommandIntent(dmHq, {
    operationId: "browser-hq-submit",
    stage: "orders",
    seat: "blue:hq",
    originalText: "总部维持现状并出动两架次制空",
    candidate: {
      id: "browser-hq-hold",
      kind: "hold",
      units: [],
      airOrders: [
        {
          shareId: "browser-cap",
          baseId: "blue-fulda-ab",
          theater: "fulda",
          mission: "cap",
          sorties: 2,
        },
      ],
    },
  });
  service.confirmCommandIntent(dmHq, {
    operationId: "browser-hq-confirm",
    intentId: hqIntent.intentId,
    expectedVersion: 1,
  });
  const dmNorth = service.authenticate(env.tokens["blue:northag"]!);
  const complexIntent = await service.submitCommandIntent(dmNorth, {
    operationId: "browser-northag-submit",
    stage: "orders",
    seat: "blue:northag",
    originalText: "蓝方北德旅组织迟滞防御",
    candidate: {
      id: "browser-northag-complex",
      kind: "command",
      publicIntent: "delay",
      units: ["blue-northag-bde"],
      text: "组织迟滞防御",
    },
  });
  assert.equal(complexIntent.status, "awaiting_confirmation");
  const beforeFiles = hashFiles(env.saveDir);

  const running = await listenViewerServer({
    saveDir: env.saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
    runtime: service,
  });
  t.after(() => running.close());
  const browser = await launchChromium(executable);
  try {
    await browser.evaluate(
      `location.href = ${JSON.stringify(`${running.url}?token=${encodeURIComponent(TOKENS.host)}`)}`,
    );
    await browser.waitFor(
      "document.readyState === 'complete' && document.querySelectorAll('#timeline button').length >= 1 && document.getElementById('review-toggle')",
      15000,
    );
    await browser.waitFor("document.getElementById('loading').hidden");
    await browser.evaluate(`window.calls=[]; const originalFetch=window.fetch.bind(window);
      window.fetch=async(path, opts={})=>{ if(String(path).includes('/api/runtime/')) calls.push([String(path),opts.method||'GET']);
        return originalFetch(path,opts); };document.getElementById('review-toggle').click()`);
    await browser.waitFor(
      `!document.getElementById('review').hidden && document.querySelectorAll('#review .command-intent').length === 3`,
      15000,
    );
    assert.equal(
      await browser.evaluate<string>("document.getElementById('map').dataset.preview"),
      "none",
    );
    const panel = await browser.evaluate<string>(`(() => {
      const review = document.getElementById('review');
      const blue = review.querySelector('[data-seat="blue:fulda"]');
      return JSON.stringify({
        text: review.innerText,
        blueVersion: blue?.dataset.version,
        blueStatus: blue?.dataset.status,
        blueSource: blue?.dataset.source,
        original: blue?.querySelector('.command-original')?.dataset.originalText,
        formatted: blue?.querySelector('.command-formatted')?.dataset.formattedCommand,
        hqStatus: review.querySelector('[data-seat="blue:hq"]')?.dataset.status,
        previewStatus: blue?.querySelector('.command-preview')?.dataset.status,
        northReview: review.querySelector('[data-seat="blue:northag"] .command-preview')?.innerText,
        northStatus: review.querySelector('[data-seat="blue:northag"] .command-preview')?.dataset.status,
      });
    })()`);
    const view = JSON.parse(panel) as Record<string, string>;
    assert.match(view.text!, /决策原话[\s\S]*重新部署/);
    assert.match(view.text!, /PRIVATE_BROWSER_ORIGINAL_V2 第11装甲骑兵团向西南机动/);
    assert.match(view.text!, /browser-blue-candidate/);
    assert.match(view.text!, /未发布预演/);
    assert.match(view.text!, /等待本席 DM 确认/);
    assert.match(view.text!, /本席 DM 已确认（正式发布前）/);
    assert.equal(view.blueVersion, "2");
    assert.equal(view.blueStatus, "awaiting_confirmation");
    assert.equal(view.blueSource, "ga");
    assert.equal(view.original, "PRIVATE_BROWSER_ORIGINAL_V2 第11装甲骑兵团向西南机动");
    assert.match(view.formatted!, /browser-blue-candidate/);
    assert.equal(view.hqStatus, "confirmed");
    assert.equal(view.previewStatus, undefined);
    assert.equal(view.northStatus, undefined);
    assert.equal(await browser.evaluate(`calls.length===1 && calls[0][0].includes('includePreview=false')`), true);

    const beforePreview = await browser.evaluate<string>(
      "document.getElementById('map').toDataURL()",
    );
    await browser.evaluate(
      `document.querySelector('#review [data-seat="blue:fulda"] .preview-run').click()`,
    );
    await browser.waitFor(
      "document.getElementById('map').dataset.preview === 'ready' && document.getElementById('map').dataset.previewOnly === 'true'",
      15000,
    );
    const previewState = await browser.evaluate<Record<string, string>>(`(() => {
      const canvas = document.getElementById('map');
      const card = document.querySelector('#review [data-seat="blue:fulda"]');
      return {
        preview: canvas.dataset.preview,
        moves: canvas.dataset.previewMoves,
        contacts: canvas.dataset.previewContacts,
        warnings: canvas.dataset.previewWarnings,
        text: card.querySelector('.command-preview').innerText,
        changed: String(canvas.toDataURL() !== ${JSON.stringify(beforePreview)}),
      };
    })()`);
    assert.equal(previewState.preview, "ready");
    assert.equal(previewState.moves, "1");
    assert.equal(Number(previewState.contacts) > 0, true);
    assert.equal(Number(previewState.warnings) > 0, true);
    assert.match(previewState.text!, /警告 POSSIBLE_CONTACT/);
    assert.match(previewState.text!, /未发布预演/);
    assert.equal(previewState.changed, "true");

    // 复杂行动待裁判显示在地图与面板。
    await browser.evaluate(
      `document.querySelector('#review [data-seat="blue:northag"] .preview-run').click()`,
    );
    await browser.waitFor("document.getElementById('map').dataset.preview === 'pending_ruling'");
    assert.match(await browser.evaluate<string>(`document.querySelector('#review .preview-result').innerText`), /复杂行动待裁判[\s\S]*MOVE_TARGET_UNRESOLVED/);
    assert.equal(
      await browser.evaluate<string>("document.getElementById('map').dataset.previewMoves"),
      "0",
    );

    // 回到正式状态：清除预演图层并还原正式地图画面。
    await browser.evaluate(`document.querySelector('#review .review-official').click()`);
    await browser.waitFor("document.getElementById('map').dataset.preview === 'none'");
    const restored = await browser.evaluate<{ preview: string; same: boolean }>(
      `(() => {
        const canvas = document.getElementById('map');
        return {
          preview: canvas.dataset.preview,
          same: canvas.toDataURL() === ${JSON.stringify(beforePreview)},
        };
      })()`,
    );
    assert.equal(restored.preview, "none");
    assert.equal(restored.same, true);

    const count = await browser.evaluate('calls.length');
    await browser.evaluate(
      `document.querySelector('#review [data-seat="blue:fulda"] .version-btn[data-version="1"]').click()`,
    );
    await browser.waitFor(
      `document.querySelector('#review [data-seat="blue:fulda"] .preview-run').disabled && document.getElementById('map').dataset.preview === 'none'`,
      15000,
    );
    const staleText = await browser.evaluate<string>(
      `document.querySelector('#review [data-seat="blue:fulda"] .command-preview').innerText`,
    );
    assert.match(staleText, /历史记录只读/);
    assert.equal(await browser.evaluate('calls.length'), count);
    await browser.evaluate(
      `document.querySelector('#review [data-seat="blue:fulda"] .version-btn[data-version="2"]').click()`,
    );
    await browser.evaluate(`document.querySelector('#review [data-seat="blue:fulda"] .preview-run').click()`);
    await browser.waitFor("document.getElementById('map').dataset.preview === 'ready'");
    await browser.evaluate(`document.querySelector('[data-key="red:fulda"]').click()`);
    assert.equal(await browser.evaluate(`document.querySelector('#review-seat').options.length === ${env.scenario.meta.seats.length + 1} && !!document.querySelector('.review-empty') && document.querySelector('#map').dataset.preview === 'none'`), true);
    assert.equal(await browser.evaluate(`calls.every(([,method])=>method==='GET')`), true);
    await browser.waitFor("document.getElementById('map').dataset.preview === 'none'");

    // 本机复盘服务只对 loopback 监听，并将命令审阅请求绑定到当前 GM；无需在 URL 或浏览器存储中重复输入令牌。
    await browser.evaluate(
      `sessionStorage.clear(); localStorage.clear(); location.href = ${JSON.stringify(`${running.url}?unauthenticated=1`)}`,
    );
    await browser.waitFor(`location.search.includes('unauthenticated') && document.getElementById('loading').hidden`, 15000);
    await browser.evaluate(`document.getElementById('review-toggle').click()`);
    await browser.waitFor(`document.getElementById('review').dataset.state === 'ready'`, 15000);
    const localGmText = await browser.evaluate<string>(
      "document.getElementById('review').innerText + document.body.innerText",
    );
    assert.match(localGmText, /PRIVATE_BROWSER_ORIGINAL_V2/);
    assert.match(localGmText, /重新部署/);

    await browser.evaluate(
      `location.href = ${JSON.stringify(`${running.url}?token=${encodeURIComponent(seatToken("red:fulda"))}`)}`,
    );
    await browser.waitFor(`document.getElementById('loading').hidden && sessionStorage.getItem('dashToFuldaToken') === '${seatToken('red:fulda')}'`, 15000);
    await browser.evaluate(`document.getElementById('review-toggle').click()`);
    await browser.waitFor(
      `document.getElementById('review').dataset.state === 'ready'`,
      15000,
    );
    const enemyText = await browser.evaluate<string>(
      "document.getElementById('review').innerText + document.body.innerText",
    );
    assert.equal(enemyText.includes("PRIVATE_BROWSER_ORIGINAL_V2"), false);
    assert.equal(enemyText.includes("browser-blue-candidate"), false);

    assert.deepEqual(hashFiles(env.saveDir), beforeFiles);
  } finally {
    await browser.close();
  }
});
