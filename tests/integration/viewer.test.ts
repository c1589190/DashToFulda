import { FIXTURE_SEATS } from "../fixture-scenario.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sha256Hex } from "../../src/storage/digest.js";
import { executeScenarioRound } from "../../src/campaign/service.js";
import { buildTimeline } from "../../src/review/timeline.js";
import { loadFixture } from "../fixture-scenario.js";
import { initializeStore } from "../../src/storage/campaign-store.js";
import { lonLatToSamplePixel } from "../../src/terrain/index.js";
import { listenViewerServer } from "../../src/viewer/index.js";
import { hashFiles, makeTempDir, listFilesRecursive } from "../helpers.js";

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");

function createDemoSave(): string {
  const scenario = loadFixture();
  const saveDir = makeTempDir("viewer-demo");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  executeScenarioRound({ saveDir, round: scenario.rounds[0]! });
  executeScenarioRound({ saveDir, round: scenario.rounds[1]! });
  return saveDir;
}

test("4.2 只读复盘服务提供分层设色投影、地形点查与兵牌定位，不暴露私令", async () => {
  const saveDir = createDemoSave();
  const running = await listenViewerServer({
    saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
  });
  try {
    const html = await fetch(running.url).then((res) => res.text());
    const js = await fetch(`${running.url}app.js`).then((res) => res.text());
    const css = await fetch(`${running.url}style.css`).then((res) => res.text());
    assert.equal(html.includes('id="map"'), true);
    assert.equal(html.includes('id="timeline"'), true);
    assert.equal(html.includes('id="legend"'), true);
    assert.equal(html.includes('id="terrain-query"'), true);
    assert.equal(html.includes("http://"), false);
    assert.equal(html.includes("https://"), false);
    assert.equal(js.includes("http://"), false);
    assert.equal(js.includes("https://"), false);
    assert.equal(css.includes("http://"), false);

    const projectionResponse = await fetch(`${running.url}api/projection`);
    assert.equal(projectionResponse.status, 200);
    const rawProjection = await projectionResponse.text();
    assert.equal(rawProjection.includes("PRIVATE_ORDER"), false);
    assert.equal(rawProjection.includes("PRIVATE_GUIDANCE"), false);
    assert.equal(rawProjection.includes("frozenOrders"), false);
    assert.equal(rawProjection.includes("refereeInput"), false);
    assert.equal(rawProjection.includes("privateGuidance"), false);
    const projection = JSON.parse(rawProjection);
    assert.equal(projection.synthetic, true);
    assert.equal(projection.currentHour, 8);
    assert.equal(projection.currentLabel, "H+8");
    assert.equal(projection.defaultSelectedHour, 8);
    assert.equal(projection.notice.includes("合成裁判数据"), true);
    assert.equal(projection.labels.terrain.includes("真实地形"), true);
    assert.equal(projection.labels.adjudication.includes("合成裁判数据"), true);
    assert.equal(projection.labels.view.includes("裁判全图视角"), true);
    assert.deepEqual(
      projection.nodes.map((node: { hour: number }) => node.hour),
      [0, 4, 8],
    );
    const expectedTimeline = buildTimeline(saveDir);
    assert.deepEqual(projection.nodes, expectedTimeline.nodes);
    assert.deepEqual(Object.keys(projection.terrain).sort(), [
      "attribution",
      "bounds",
      "colorRamp",
      "cropMethod",
      "description",
      "elevation",
      "grid",
      "license",
      "name",
      "nodataPolicy",
      "registration",
      "slope",
      "verifyPoints",
    ]);
    assert.equal(projection.terrain.colorRamp.levels.length >= 5, true);
    assert.equal(projection.terrain.colorRamp.rgb.length, projection.terrain.colorRamp.levels.length);

    // 战区单位允许部署在精确点查栅格外，仍须落在德国战区图内。
    for (const node of projection.nodes) {
      const grid = projection.terrain.grid;
      const commands = node.state.units.filter(
        (u: { symbol: { arm: string } }) => u.symbol.arm === "headquarters",
      );
      assert.equal(commands.length, FIXTURE_SEATS.length);
      assert.equal(new Set(commands.map((u: { formation: { seat: string } }) => u.formation.seat)).size, FIXTURE_SEATS.length);
      for (const unit of node.state.units) {
        const pixel = lonLatToSamplePixel(projection.terrain, unit.location.lon, unit.location.lat);
        const x = pixel.col + grid.crop.col,
          y = pixel.row + grid.crop.row;
        assert.ok(x >= 0 && x < grid.fullWidth && y >= 0 && y < grid.fullHeight, unit.id);
        if (unit.formation.seat.endsWith(":northag")) assert.ok(unit.location.lat > 52, unit.id);
        else if (unit.symbol.arm !== "headquarters")
          assert.ok(pixel.col >= 0 && pixel.col < 320 && pixel.row >= 0 && pixel.row < 256, unit.id);
      }
      for (const airbase of node.state.airbases) {
        assert.ok(airbase.location);
        const pixel = lonLatToSamplePixel(projection.terrain, airbase.location.lon, airbase.location.lat);
        if (airbase.id === "blue-northag-ab") {
          assert.ok(
            airbase.location.lat > 52 &&
              pixel.row + grid.crop.row >= 0 &&
              pixel.col + grid.crop.col < grid.fullWidth,
          );
          continue;
        }
        assert.equal(pixel.col >= 0 && pixel.col < 320, true, airbase.id);
        assert.equal(pixel.row >= 0 && pixel.row < 256, true, airbase.id);
      }
    }
    const h0Unit = projection.nodes[0].state.units.find((unit: { id: string }) => unit.id === "blue-11acr");
    const h4Unit = projection.nodes[1].state.units.find((unit: { id: string }) => unit.id === "blue-11acr");
    assert.notDeepEqual(
      lonLatToSamplePixel(projection.terrain, h0Unit.location.lon, h0Unit.location.lat),
      lonLatToSamplePixel(projection.terrain, h4Unit.location.lon, h4Unit.location.lat),
    );

    // 离线点查值与样例核验点一致，越界/无数据不以 0 代替。
    for (const point of projection.terrain.verifyPoints.slice(0, 6)) {
      const byPixel = await fetch(`${running.url}api/terrain/point?col=${point.col}&row=${point.row}`).then(
        (res) => res.json(),
      );
      assert.equal(byPixel.ok, true);
      assert.equal(byPixel.elevationMeters, point.elevationMeters);
      assert.equal(byPixel.slopeHundredthsDegree, point.slopeHundredthsDegree);
      const byGeo = await fetch(`${running.url}api/terrain/point?lon=${point.lon}&lat=${point.lat}`).then((res) =>
        res.json(),
      );
      assert.equal(byGeo.ok, true);
      assert.equal(byGeo.col, point.col);
      assert.equal(byGeo.row, point.row);
      assert.equal(byGeo.elevationMeters, point.elevationMeters);
    }
    const outside = await fetch(`${running.url}api/terrain/point?col=9999&row=-1`).then((res) => res.json());
    assert.equal(outside.ok, false);
    assert.equal(outside.errorCode, "OUT_OF_BOUNDS");
    assert.equal(Object.prototype.hasOwnProperty.call(outside, "elevationMeters"), false);
    const bad = await fetch(`${running.url}api/terrain/point?col=abc&row=1`);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).errorCode, "INVALID_COORDINATE");

    const toBuffer = (ab: ArrayBuffer): Buffer => {
      const view = new Uint8Array(ab);
      const out = Buffer.alloc(view.byteLength);
      for (let i = 0; i < view.byteLength; i += 1) out[i] = view[i]!;
      return out;
    };
    const elevBuffer = toBuffer(
      await fetch(`${running.url}api/terrain/elevation.bin`).then((res) => res.arrayBuffer()),
    );
    const slopeBuffer = toBuffer(
      await fetch(`${running.url}api/terrain/slope.bin`).then((res) => res.arrayBuffer()),
    );
    assert.equal(elevBuffer.length, 320 * 256 * 2);
    assert.equal(slopeBuffer.length, 320 * 256 * 2);
    const localMetadata = JSON.parse(readFileSync(join(terrainDir, "metadata.json"), "utf8"));
    assert.equal(sha256Hex(elevBuffer), localMetadata.elevation.sha256);
    assert.equal(sha256Hex(slopeBuffer), localMetadata.slope.sha256);
  } finally {
    await running.close();
  }
});

test("4.4 仅浏览只读 API/页面不修改存档、私令与候选不暴露、POST 被拒绝", async () => {
  const saveDir = createDemoSave();
  const beforeFiles = listFilesRecursive(saveDir);
  const beforeHash = hashFiles(saveDir);
  const running = await listenViewerServer({
    saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
  });
  try {
    await fetch(running.url).then((res) => res.text());
    await fetch(`${running.url}app.js`).then((res) => res.text());
    await fetch(`${running.url}style.css`).then((res) => res.text());
    await fetch(`${running.url}api/projection`).then((res) => res.text());
    await fetch(`${running.url}api/terrain/elevation.bin`).then((res) => res.arrayBuffer());
    await fetch(`${running.url}api/terrain/slope.bin`).then((res) => res.arrayBuffer());
    await fetch(`${running.url}api/terrain/point?col=160&row=129`).then((res) => res.json());
    const post = await fetch(`${running.url}api/projection`, { method: "POST" });
    assert.equal(post.status, 405);
    const deleteRes = await fetch(`${running.url}api/projection`, { method: "DELETE" });
    assert.equal(deleteRes.status, 405);
    const unknown = await fetch(`${running.url}api/history`);
    assert.equal(unknown.status, 404);
    const rawHistory = await fetch(`${running.url}history/round-000-004-x.json`);
    assert.equal(rawHistory.status, 404);
    assert.deepEqual(listFilesRecursive(saveDir), beforeFiles);
    assert.deepEqual(hashFiles(saveDir), beforeHash);
  } finally {
    await running.close();
  }
});
