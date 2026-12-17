import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { normalizeEquipmentCatalog } from "../formations/equipment.js";
import { normalizeTemplateLibrary } from "../formations/templates.js";
import type { FormationDocument } from "../formations/model.js";
import type { DeploymentDocument } from "../deployment/types.js";
import { digestOf } from "../storage/digest.js";
import type { Logger } from "../logging/logger.js";
import { buildOrbatViewData, type OrbatViewData } from "./view-data.js";

export interface OrbatViewerOptions {
  assetsDir?: string;
  viewerDir?: string;
  formationPath?: string;
  deploymentsPath?: string;
  catalogPath?: string;
  templatesPath?: string;
  logger?: Logger;
}

export interface RunningOrbatViewer {
  server: Server;
  url: string;
  port: number;
  close: () => Promise<void>;
}

export function sampleAssetPaths(options: OrbatViewerOptions = {}): {
  formationPath: string;
  deploymentsPath: string;
  catalogPath: string;
  templatesPath: string;
  viewerDir: string;
  orbatDir: string;
} {
  const assetsDir = resolve(options.assetsDir ?? resolve(process.cwd(), "assets"));
  return {
    formationPath: resolve(options.formationPath ?? resolve(assetsDir, "orbat/us-3ad-synthetic/formation.json")),
    deploymentsPath: resolve(options.deploymentsPath ?? resolve(assetsDir, "orbat/us-3ad-synthetic/deployments.json")),
    catalogPath: resolve(options.catalogPath ?? resolve(assetsDir, "orbat/equipment-catalog.json")),
    templatesPath: resolve(options.templatesPath ?? resolve(assetsDir, "orbat/templates/us-army-1980.json")),
    viewerDir: resolve(options.viewerDir ?? resolve(assetsDir, "viewer/orbat")),
    orbatDir: resolve(assetsDir, "orbat"),
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function buildSampleOrbatViewData(options: OrbatViewerOptions = {}): OrbatViewData {
  const started = performance.now();
  const paths = sampleAssetPaths(options);
  try {
    const document = readJson<FormationDocument>(paths.formationPath);
    const deployments = readJson<DeploymentDocument>(paths.deploymentsPath);
    const catalog = normalizeEquipmentCatalog(readJson<unknown>(paths.catalogPath));
    const templates = normalizeTemplateLibrary(readJson<unknown>(paths.templatesPath));
    if (document.equipmentCatalogRef && document.equipmentCatalogRef.digest !== digestOf(catalog)) {
      throw new Error("装备目录摘要与编制引用不一致");
    }
    const templateRef = document.templatesRef?.[0];
    if (templateRef && templateRef.digest !== digestOf(templates)) {
      throw new Error("模板库摘要与编制引用不一致");
    }
    return buildOrbatViewData(document, {
      catalog,
      state: { formations: document, deployments },
      ...(options.logger ? { logger: options.logger } : {}),
    });
  } catch (error) {
    options.logger?.error("orbat.render_failed", {
      operation: "orbat",
      result: "failed",
      errorCode: "VIEW_DATA_BUILD_FAILED",
      durationMs: performance.now() - started,
    });
    throw error;
  }
}

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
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

function safeFile(root: string, relative: string): string | null {
  if (relative.includes("..") || relative.startsWith("/") || relative.includes("\\")) return null;
  const target = resolve(root, relative);
  if (target !== resolve(root) && !target.startsWith(resolve(root) + sep)) return null;
  return target;
}

function sendFile(res: ServerResponse, path: string): boolean {
  if (!existsSync(path)) return false;
  const ext = path.slice(path.lastIndexOf("."));
  const body = readFileSync(path);
  res.writeHead(200, {
    "Content-Type": STATIC_TYPES[ext] ?? "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  res.end(body);
  return true;
}

export function createOrbatViewerServer(options: OrbatViewerOptions = {}): Server {
  const paths = sampleAssetPaths(options);
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      sendJson(res, 405, { errorCode: "METHOD_NOT_ALLOWED", message: "编制图验收服务仅支持 GET" });
      return;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if (pathname === "/api/orbat") {
      try {
        const data = buildSampleOrbatViewData(options);
        const body = JSON.stringify(data);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": Buffer.byteLength(body),
          "Cache-Control": "no-store",
        });
        res.end(method === "HEAD" ? undefined : body);
      } catch (error) {
        options.logger?.error("orbat.render_failed", {
          operation: "orbat",
          result: "failed",
          errorCode: "VIEW_DATA_FAILED",
        });
        sendJson(res, 500, {
          errorCode: "ORBAT_RENDER_FAILED",
          message: error instanceof Error ? error.message : "编制图数据生成失败",
        });
      }
      return;
    }
    const routes: Record<string, string> = {
      "/": resolve(paths.viewerDir, "index.html"),
      "/index.html": resolve(paths.viewerDir, "index.html"),
      "/style.css": resolve(paths.viewerDir, "style.css"),
      "/app.js": resolve(paths.viewerDir, "app.js"),
      "/details.js": resolve(paths.viewerDir, "details.js"),
      "/orbat/orbat-view.js": resolve(paths.orbatDir, "orbat-view.js"),
      "/orbat/orbat-view-model.js": resolve(paths.orbatDir, "orbat-view-model.js"),
      "/orbat/orbat-view-render.js": resolve(paths.orbatDir, "orbat-view-render.js"),
      "/orbat/orbat-view-interactions.js": resolve(paths.orbatDir, "orbat-view-interactions.js"),
    };
    if (routes[pathname]) {
      if (!sendFile(res, routes[pathname]!)) sendJson(res, 404, { errorCode: "NOT_FOUND" });
      return;
    }
    if (pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    // 仅允许读取 viewer/orbat 目录内静态文件，禁止越界。
    const rel = pathname.replace(/^\/+/, "");
    const viewerCandidate = safeFile(paths.viewerDir, rel);
    if (viewerCandidate && sendFile(res, viewerCandidate)) return;
    sendJson(res, 404, { errorCode: "NOT_FOUND", message: "未知路径" });
  });
}

export function listenOrbatViewerServer(
  options: OrbatViewerOptions & { host?: string; port?: number } = {},
): Promise<RunningOrbatViewer> {
  const host = options.host ?? "127.0.0.1";
  const server = createOrbatViewerServer(options);
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4174, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : options.port ?? 4174;
      resolvePromise({
        server,
        port,
        url: `http://${host}:${port}/`,
        close: () => new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done()))),
      });
    });
  });
}

function parseArgs(argv: string[]): { port: number; host: string; open: boolean } {
  let port = Number(process.env.ORBAT_PORT ?? 4174);
  let host = process.env.ORBAT_HOST ?? "127.0.0.1";
  let open = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--port" && next) {
      port = Number(next);
      i += 1;
    } else if (arg === "--host" && next) {
      host = next;
      i += 1;
    } else if (arg === "--open") {
      open = true;
    }
  }
  return { port, host, open };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const running = await listenOrbatViewerServer({ host: args.host, port: args.port });
  console.log(`DashToFulda 图形化编制图验收页已启动：${running.url}`);
  console.log("数据：assets/orbat/us-3ad-synthetic/formation.json（合成验收样例）");
  console.log("按 Ctrl+C 结束。");
  if (args.open) {
    const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const child = spawn(command, process.platform === "win32" ? ["/c", "start", "", running.url] : [running.url], {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {});
    child.unref();
  }
  const shutdown = (): void => {
    running.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main().catch((error: unknown) => {
    console.error("编制图验收服务启动失败：", error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
