import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildViewerProjection } from "../review/projection.js";
import { loadPublishedRecon } from '../storage/recon-store.js';
import { reviewerSessions } from './session.js';
import { viewerAccess, viewerProgress, reviewRequest } from './gm-timeline.js';
import { isIPv4 } from 'node:net';
import { commandGroups } from './command-groups.js';
import { intelligenceFrame } from './intelligence.js';
import { publishedOrbat } from "./orbat.js";
import { TheaterAtlas } from '../terrain/atlas.js';
import { TerrainRaster } from "../terrain/raster.js";
import { WorkStore } from '../runtime/store.js';
import type { DecisionRuntimeService } from "../runtime/service.js";
import type { Principal } from "../runtime/types.js";
import { diceRequest } from './dice.js';
import { handleRuntimeApi } from "../runtime/http-api.js";

export interface ViewerServerOptions {
  saveDir: string;
  terrainDir?: string;
  atlasDir?: string;
  scenarioDir?: string;
  viewerAssetsDir?: string;
  host?: string;
  port?: number;
  /** 可选：GM 工作台实时进度与操作接口，与 MCP 共用同一战役应用服务。 */
  runtime?: DecisionRuntimeService;
  readOnly?: boolean;
  publishedReview?: boolean;
  privateOrders?: boolean;
  instanceId?: string;
  prepare?: (options: ViewerServerOptions) => void;
}

export interface RunningViewer {
  server: Server;
  url: string;
  port: number;
  close: () => Promise<void>;
}

const STATIC_FILES: Record<string, { file: string; contentType: string }> = {
  "/": { file: "index.html", contentType: "text/html; charset=utf-8" },
  ...Object.fromEntries(
    ["orbat-view", "orbat-view-model", "orbat-view-interactions", "orbat-view-render"].map((name) => [
      `/orbat/${name}.js`,
      { file: `../orbat/${name}.js`, contentType: "text/javascript; charset=utf-8" },
    ]),
  ),
  ...Object.fromEntries(['intel', 'intel-map', 'intel-editor', 'intel-draft', 'intel-detail'].map(name => [
    `/${name}.js`, {file:`${name}.js`,contentType:'text/javascript; charset=utf-8'},
  ])),
  '/intel.css': {file:'intel.css', contentType:'text/css; charset=utf-8'},
  '/intel-sample.json': {file:'intel-sample.json', contentType:'application/json'},
  "/orbat/details.js": { file: "orbat/details.js", contentType: "text/javascript; charset=utf-8" },
  "/formation-window.js": { file: "formation-window.js", contentType: "text/javascript; charset=utf-8" },
  "/formation-window.css": { file: "formation-window.css", contentType: "text/css; charset=utf-8" },
  "/recon-preview.js": { file: "recon-preview.js", contentType: "text/javascript; charset=utf-8" },
  "/battle-table.js": { file: "battle-table.js", contentType: "text/javascript; charset=utf-8" },
  "/battle-map.js": { file: "battle-map.js", contentType: "text/javascript; charset=utf-8" },
  "/battle-front.js": { file: "battle-front.js", contentType: "text/javascript; charset=utf-8" },
  "/battles.js": { file: "battles.js", contentType: "text/javascript; charset=utf-8" },
  "/dossier.js": { file: "dossier.js", contentType: "text/javascript; charset=utf-8" },
  "/workspace.js": { file: "workspace.js", contentType: "text/javascript; charset=utf-8" },
  "/review-desk.js": { file: "review-desk.js", contentType: "text/javascript; charset=utf-8" },
  "/review-history.js": { file: "review-history.js", contentType: "text/javascript; charset=utf-8" },
  "/review-r2-effects.js": { file: "review-r2-effects.js", contentType: "text/javascript; charset=utf-8" },
  "/review-desk.css": { file: "review-desk.css", contentType: "text/css; charset=utf-8" },
  ...Object.fromEntries(['timeline-desk', 'timeline-editor', 'timeline-operations', 'timeline-power', 'timeline-view'].map(name => [
    `/${name}.js`, { file: `${name}.js`, contentType: 'text/javascript; charset=utf-8' },
  ])),
  '/timeline-desk.css': { file: 'timeline-desk.css', contentType: 'text/css; charset=utf-8' },
  '/r2-orders.html': { file: 'r2-orders.html', contentType: 'text/html; charset=utf-8' },
  '/r2-orders.js': { file: 'r2-orders.js', contentType: 'text/javascript; charset=utf-8' },
  '/tactics.html': { file: 'tactics.html', contentType: 'text/html; charset=utf-8' },
  '/tactics.js': { file: 'tactics.js', contentType: 'text/javascript; charset=utf-8' },
  '/tactics.css': { file: 'tactics.css', contentType: 'text/css; charset=utf-8' },
  '/rules.html': { file: 'rules.html', contentType: 'text/html; charset=utf-8' },
  '/rules.js': { file: 'rules.js', contentType: 'text/javascript; charset=utf-8' },
  '/operations.js': {file:'operations.js',contentType:'text/javascript; charset=utf-8'},
  '/operations.css': {file:'operations.css',contentType:'text/css; charset=utf-8'},
  "/chat-desk.js": { file: "chat-desk.js", contentType: "text/javascript; charset=utf-8" },
  "/chat-desk.css": { file: "chat-desk.css", contentType: "text/css; charset=utf-8" },
  "/atlas.js": { file: "atlas.js", contentType: "text/javascript; charset=utf-8" },
  "/command-overlay.js": { file: "command-overlay.js", contentType: "text/javascript; charset=utf-8" },
  '/command-cards.js': { file: 'command-cards.js', contentType: 'text/javascript; charset=utf-8' },
  "/command-review.js": { file: "command-review.js", contentType: "text/javascript; charset=utf-8" },
  "/command-preview-overlay.js": { file: "command-preview-overlay.js", contentType: "text/javascript; charset=utf-8" },
  "/command-review.css": { file: "command-review.css", contentType: "text/css; charset=utf-8" },
  "/poster.html": { file: "poster.html", contentType: "text/html; charset=utf-8" },
  "/poster.js": { file: "poster.js", contentType: "text/javascript; charset=utf-8" },
  "/poster-map.js": { file: "poster-map.js", contentType: "text/javascript; charset=utf-8" },
  "/overview.js": { file: "overview.js", contentType: "text/javascript; charset=utf-8" },
  "/workspace.css": { file: "workspace.css", contentType: "text/css; charset=utf-8" },
  "/germany.json": { file: "germany.json", contentType: "application/json" },
  "/overview.webp": { file: "overview.webp", contentType: "image/webp" },
  "/east-relief.webp": { file: "east-relief.webp", contentType: "image/webp" },
  "/roads.webp": { file: "roads.webp", contentType: "image/webp" },
  "/rivers.webp": { file: "rivers.webp", contentType: "image/webp" },
  "/layers.json": { file: "layers.json", contentType: "application/json" },
  "/counter-index.js": { file: "counter-index.js", contentType: "text/javascript; charset=utf-8" },
  "/cartography.js": { file: "cartography.js", contentType: "text/javascript; charset=utf-8" },
  '/dice.js': {file:'dice.js',contentType:'text/javascript; charset=utf-8'},
  '/dice.css': {file:'dice.css',contentType:'text/css; charset=utf-8'},
  '/gm-timeline.js': {file:'gm-timeline.js',contentType:'text/javascript; charset=utf-8'},
  '/gm-follow.js': {file:'gm-follow.js',contentType:'text/javascript; charset=utf-8'},
  "/app.js": { file: "app.js", contentType: "text/javascript; charset=utf-8" },
  "/style.css": { file: "style.css", contentType: "text/css; charset=utf-8" },
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function queryNumber(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : Number.NaN;
}

export function createViewerServer(options: ViewerServerOptions, server = createServer()): Server {
  const saveDir = resolve(options.saveDir);
  if(options.runtime && resolve(options.runtime.store.saveDir)!==saveDir)throw Error('VIEWER_INSTANCE_MISMATCH');
  const localStore=options.runtime?.store ?? new WorkStore(saveDir);
  const terrainDir = resolve(options.terrainDir ?? resolve(process.cwd(), "assets", "terrain"));
  const scenarioDir = resolve(options.scenarioDir ?? resolve(process.cwd(), "assets", "scenario"));
  const viewerAssetsDir = resolve(options.viewerAssetsDir ?? resolve(process.cwd(), "assets", "viewer"));
  const attachGroups = commandGroups(scenarioDir);
  const paletteFile = resolve(scenarioDir, 'counter-colors.json');
  const palette = existsSync(paletteFile) ? JSON.parse(readFileSync(paletteFile, 'utf8')) : null;
  const seats = Object.fromEntries(Object.entries(palette?.seats ?? {}).flatMap(([id, entry]) => {
    const style = entry as {label?: string; color?: string} | null;
    if (!/^(blue|red):[\w-]+$/.test(id) || typeof style?.label !== 'string' ||
      typeof style.color !== 'string' || !/^#[\da-f]{6}$/i.test(style.color)) return [];
    return [[id, {color:style.color, label:style.label.slice(0,32)}]];
  }));
  const atlasDir = resolve(options.atlasDir ?? (
    existsSync(resolve('.runtime/atlas/manifest.json')) ? '.runtime/atlas' : 'assets/atlas'
  ));
  const viewerHost = options.host ?? '127.0.0.1';
  const sessions=reviewerSessions();
  const local = (address = '') => {
    const ip = address.replace(/^::ffff:/, '');
    return ip === '::1' || (isIPv4(ip) && ip.startsWith('127.'));
  };
  function localReviewer(req: IncomingMessage, hostOnly = false): Principal | undefined {
    if (!(viewerHost === 'localhost' || local(viewerHost)) || !local(req.socket.localAddress) ||
        !local(req.socket.remoteAddress) || !/^(localhost|127(?:\.\d+){3}|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '') ||
        (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])))) return;
    if (hostOnly && (options.readOnly || req.headers['x-fulda-workbench'] !== 'local' ||
        req.headers['sec-fetch-site'] !== 'same-origin' ||
        (req.method === 'POST' && req.headers.origin !== `http://${req.headers.host}`))) return;
    const campaign=options.runtime?.store.readCampaign();
    if(campaign?.externalCommand && options.runtime){
      const reviewer=sessions.resolve(req,options.runtime);
      if(!reviewer || (hostOnly && reviewer.role!=='host' && req.url!=='/api/runtime/call'))return;
      return {participantId:reviewer.participantId};
    }
    const appointments = campaign?.appointments ?? [];
    const appointment = appointments.find(item => item.status === 'active' && item.role === 'host') ??
      (!hostOnly ? appointments.find(item => item.status === 'active' && item.role === 'gm') : undefined);
    if (appointment) return { participantId: appointment.participantId };
  }
  const atlas = existsSync(resolve(atlasDir, 'manifest.json')) ? new TheaterAtlas(atlasDir) : undefined;
  const raster = TerrainRaster.loadFromDirectory(terrainDir);
  const staticBodies = new Map<string, { body: Buffer; contentType: string }>();
  for (const [route, spec] of Object.entries(STATIC_FILES)) {
    const file = resolve(viewerAssetsDir, spec.file);
    if (!existsSync(file)) {
      throw new Error(`Viewer static asset missing: ${spec.file}`);
    }
    staticBodies.set(route, {
      body: readFileSync(file),
      contentType: spec.contentType,
    });
  }

  return server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (options.instanceId && req.method === 'GET' && req.url === '/api/instance') {
      res.writeHead(204, {'Cache-Control':'no-store', 'X-Fulda-Instance':options.instanceId});
      res.end();
      return;
    }
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if(options.runtime && (pathname==='/' || pathname==='/index.html' || pathname==='/api/viewer-session') && options.runtime.store.readCampaign()?.externalCommand){
      if(pathname==='/api/viewer-session'){sessions.login(req,res,options.runtime);return;}
      if(!localReviewer(req)){sessions.prompt(res);return;}
    }
    const access=()=>{
      const principal=options.runtime && localReviewer(req);
      if(principal && options.runtime) return viewerAccess(options.runtime,principal,options,sessions.scope(req));
    };
    const fullMap=['/api/projection','/api/intelligence','/api/orbat','/api/host-progress'].includes(pathname);
    const explicit=req.headers.authorization!==undefined || req.headers['x-dash-to-fulda-token']!==undefined;
    if(pathname==='/api/gm-timeline') {
      const s=options.runtime;
      if(method!=='GET' || !s || explicit || options.publishedReview===false || req.headers['sec-fetch-site']!=='same-origin' ||
        req.headers['x-fulda-workbench']!=='local' || (req.headers.origin && req.headers.origin!==`http://${req.headers.host}`)) {
        sendJson(res,403,{errorCode:'PERMISSION_DENIED'});return;
      }
      if(!localReviewer(req)) {sendJson(res,401,{errorCode:'AUTH_REQUIRED'});return;}
      const {status,data}=reviewRequest(s,access,url.searchParams);
      if('node' in data && data.node) attachGroups(data.node.state.campaignId,data.node.state.units);
      sendJson(res,status,data);return;
    }
    if(fullMap && (explicit || options.publishedReview===false || (!options.runtime && localStore.readCampaign()?.externalCommand) || (options.runtime?.store.exists() && !localReviewer(req)))) {
      sendJson(res,403,{errorCode:'MAP_ACCESS_REQUIRED'});return;
    }
    if(pathname==='/api/host-progress') {
      if(method!=='GET'||!options.runtime||!localReviewer(req)) {sendJson(res,403,{errorCode:'HOST_REQUIRED'});return;}
      try {sendJson(res,200,viewerProgress(options.runtime,access()!));} catch {sendJson(res,503,{errorCode:'WORK_UNAVAILABLE'});}
      return;
    }
    if(pathname==='/api/interactive-dice') {
      const host=localReviewer(req,true);
      if(explicit || !host || !options.runtime || options.readOnly){sendJson(res,403,{errorCode:'HOST_REQUIRED'});return;}
      void diceRequest(req,options.runtime,host).then(result=>sendJson(res,200,result),err=>{
        const code=err?.code??err?.message;
        sendJson(res,409,{errorCode:typeof code==='string'&&/^[A-Z_0-9]{2,64}$/.test(code)?code:'DICE_REQUEST_FAILED'});
      });
      return;
    }
    if (options.runtime && pathname.startsWith("/api/runtime/")) {
      if ((options.privateOrders===false && !explicit) || (options.readOnly && (method !== 'GET' || pathname.startsWith('/api/runtime/timeline/') || pathname.startsWith('/api/runtime/operations/')))) {
        sendJson(res, method === 'GET' ? 403 : 405, { errorCode: 'READ_ONLY', message: '请在正式主持工作台管理时间线' });
        return;
      }
      if(!explicit && (pathname.startsWith('/api/runtime/timeline/') || pathname.startsWith('/api/runtime/operations/')) &&
        localReviewer(req) && !localReviewer(req,true) && req.headers['sec-fetch-site']==='same-origin' && req.headers['x-fulda-workbench']==='local'){
        sendJson(res,403,{errorCode:'PERMISSION_DENIED',message:'此操作需要主推权限'});return;
      }
      void handleRuntimeApi(req, res, options.runtime, hostOnly => localReviewer(req, hostOnly));
      return;
    }
    if (method !== "GET") {
      res.setHeader("Allow", "GET");
      sendJson(res, 405, {
        errorCode: "METHOD_NOT_ALLOWED",
        message: "只读复盘仅支持 GET",
      });
      return;
    }
    if (pathname === '/api/atlas') {
      sendJson(res, 200, atlas?.metadata ?? null);
      return;
    }
    if (atlas && pathname.startsWith('/api/atlas/')) {
      const name = pathname.slice('/api/atlas/'.length);
      if (name === 'point') {
        const [col, row, lon, lat] = ['col', 'row', 'lon', 'lat'].map(k => queryNumber(url, k));
        const point = col !== undefined && row !== undefined && lon === undefined && lat === undefined
          ? atlas.queryPixel(col, row)
          : lon !== undefined && lat !== undefined && col === undefined && row === undefined
            ? atlas.queryLonLat(lon, lat) : undefined;
        if (!point) sendJson(res, 400, { ok: false, errorCode: 'INVALID_COORDINATE' });
        else void point.then(p => sendJson(res, p.ok ? 200 : p.errorCode === 'BLOCK_UNAVAILABLE' ? 503 : 400, p));
        return;
      }
      void atlas.asset(name).then(data => {
        if (!data) return sendJson(res, 404, { errorCode: 'UNKNOWN_ASSET' });
        if (name.endsWith('.gz')) res.setHeader('Content-Encoding', 'gzip');
        res.writeHead(200, {
          'Content-Type': name.endsWith('.gz') ? 'application/json' : name.endsWith('.webp') ? 'image/webp' : 'image/png',
          'Cache-Control': 'private, no-cache', 'Content-Length': data.length,
        });
        res.end(data);
      }).catch(() => sendJson(res, 503, { errorCode: 'BLOCK_UNAVAILABLE' }));
      return;
    }
    if (STATIC_FILES[pathname]) {
      const asset = staticBodies.get(pathname);
      if (!asset) return;
      res.writeHead(200, {
        "Content-Type": asset.contentType,
        "Content-Length": asset.body.length,
        "Cache-Control": "no-store",
      });
      res.end(asset.body);
      return;
    }

    const branchId = url.searchParams.get('branch') || undefined;
    if (branchId && (pathname === '/api/intelligence' || pathname === '/api/projection') && !localReviewer(req,true)) {
      sendJson(res,403,{errorCode:'HOST_REQUIRED'}); return;
    }
    if (pathname === '/api/intelligence') {
      try {
        const frame = intelligenceFrame(saveDir, url.searchParams.get('node') ?? '', url.searchParams.get('view') ?? '',branchId);
        if (frame) attachGroups(frame.campaignId, frame.units);
        sendJson(res, frame ? 200 : 404, frame ?? {errorCode:'UNKNOWN_INTEL_VIEW'});
      } catch {
        sendJson(res, 503, {errorCode:'INTELLIGENCE_UNAVAILABLE'});
      }
      return;
    }
    if (pathname === "/api/orbat") {
      try {
        const hour = queryNumber(url, 'hour');
        const root = url.searchParams.get('root');
        const data = hour === undefined || !root ? null : publishedOrbat(saveDir, hour, root, url.searchParams.get('node') ?? undefined);
        if (data) sendJson(res, 200, data);
        else sendJson(res, 404, { errorCode: 'UNKNOWN_NODE' });
      } catch {
        sendJson(res, 503, { errorCode: "ORBAT_UNAVAILABLE" });
      }
      return;
    }
    if (pathname === "/api/projection") {
      try {
        const capabilities=access();
        const progress=capabilities && options.runtime && !branchId ? viewerProgress(options.runtime,capabilities) : undefined;
        const projection = buildViewerProjection({
          refereeReview: Boolean(capabilities), privateOrders:capabilities?.privateOrders, branchId,
          saveDir,
          terrainDir,
          scenarioDir,
        });
        for (const node of projection.nodes) attachGroups(projection.campaignId, node.state.units);
        const commandReview = !branchId && !!capabilities?.privateOrders;
        const follow=!!progress;
        if(progress && options.runtime && viewerProgress(options.runtime,access()!).version!==progress.version){
          sendJson(res,409,{errorCode:'VERSION_CONFLICT'});return;
        }
        const recon=progress?.recon ? loadPublishedRecon(saveDir,progress.hour)?.publication : undefined;
        const liveReconHour=recon && recon.signature.digest===progress?.recon ? recon.result.decisionEffectiveHour : undefined;
        sendJson(res, 200, { ...projection, follow, progress, liveReconHour, counterColors: palette?.campaignId === projection.campaignId ? seats : {}, commandReview, capabilities:branchId?undefined:capabilities, timelineDesk: !branchId && !!capabilities?.manage });
      } catch {
        sendJson(res, 503, {
          errorCode: "SAVE_NOT_READY",
          message: "未找到已发布演示存档，请先运行 npm run demo",
        });
      }
      return;
    }

    if (pathname === "/api/terrain/elevation.bin" || pathname === "/api/terrain/slope.bin") {
      const buffer = pathname === "/api/terrain/elevation.bin" ? raster.rawElevation() : raster.rawSlope();
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": buffer.length,
        "Cache-Control": "no-store",
      });
      res.end(buffer);
      return;
    }

    if (pathname === "/api/terrain/point") {
      const col = queryNumber(url, "col");
      const row = queryNumber(url, "row");
      const lon = queryNumber(url, "lon");
      const lat = queryNumber(url, "lat");
      if (col !== undefined || row !== undefined) {
        if (col === undefined || row === undefined || Number.isNaN(col) || Number.isNaN(row)) {
          sendJson(res, 400, {
            ok: false,
            errorCode: "INVALID_COORDINATE",
            message: "栅格点查需要有效的 col 与 row",
          });
          return;
        }
        sendJson(res, 200, raster.tryQueryPixel(col, row));
        return;
      }
      if (lon !== undefined || lat !== undefined) {
        if (lon === undefined || lat === undefined || Number.isNaN(lon) || Number.isNaN(lat)) {
          sendJson(res, 400, {
            ok: false,
            errorCode: "INVALID_COORDINATE",
            message: "经纬度点查需要有效的 lon 与 lat",
          });
          return;
        }
        sendJson(res, 200, raster.tryQueryLonLat(lon, lat));
        return;
      }
      sendJson(res, 400, {
        ok: false,
        errorCode: "INVALID_COORDINATE",
        message: "缺少地形点查参数",
      });
      return;
    }

    sendJson(res, 404, { errorCode: "NOT_FOUND", message: "未知只读路径" });
  });
}

export function listenViewerServer(options: ViewerServerOptions): Promise<RunningViewer> {
  const host = options.host ?? "127.0.0.1";
  const server = createServer();
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4173, host, () => {
      try {
        options.prepare?.(options);
        createViewerServer(options, server);
      } catch(e) { server.close(); reject(e); return; }
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : (options.port ?? 4173);
      resolvePromise({
        server,
        port,
        url: `http://${host==='::1'?'[::1]':host}:${port}/`,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}
