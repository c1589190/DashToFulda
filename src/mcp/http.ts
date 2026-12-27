import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { RuntimeError } from "../runtime/errors.js";
import { refreshExternalTools, writerLease } from './external.js';
import { createDecisionMcpServer } from "./server.js";

interface SessionEntry {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  token: string;
}

export interface McpHttpOptions {
  external?: boolean;
  service: DecisionRuntimeService;
  host?: string;
  port?: number;
}

export interface RunningMcpHttp {
  server: Server;
  url: string;
  port: number;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string> = {}): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    return token || undefined;
  }
  const alternate = req.headers["x-dash-to-fulda-token"];
  if (typeof alternate === "string" && alternate.trim()) return alternate.trim();
  return undefined;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolvePromise(undefined);
        return;
      }
      try {
        resolvePromise(JSON.parse(text));
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}

function authenticateRequest(service: DecisionRuntimeService, req: IncomingMessage): string {
  const token = bearerToken(req);
  if (!token) {
    throw new RuntimeError("AUTH_REQUIRED", "缺少 Bearer 连接凭据");
  }
  service.authenticate(token);
  return token;
}

function errorResponse(res: ServerResponse, error: unknown): void {
  const runtime =
    error instanceof RuntimeError
      ? error
      : new RuntimeError("HTTP_ERROR", error instanceof Error ? error.message : "请求失败");
  const status = runtime.code === "AUTH_REQUIRED" ? 401 : runtime.code === "INVALID_CREDENTIAL" || runtime.code === "PARTICIPANT_REVOKED" ? 401 : runtime.code === "BODY_TOO_LARGE" ? 413 : runtime.code === "INVALID_JSON" ? 400 : 500;
  sendJson(res, status, { errorCode: runtime.code, message: runtime.message });
}

export function createMcpHttpServer(options: McpHttpOptions): Server {
  const service = options.service;
  const sessions = new Map<string, SessionEntry>();

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    let token: string;
    try {
      token = authenticateRequest(service, req);
    } catch (error) {
      errorResponse(res, error);
      return;
    }
    const method = req.method ?? "GET";
    const sessionId = req.headers["mcp-session-id"];
    const sid = typeof sessionId === "string" ? sessionId : undefined;
    try {
      if (method === "GET" || method === "DELETE") {
        if (!sid || !sessions.has(sid)) {
          sendJson(res, 404, { errorCode: "UNKNOWN_SESSION", message: "MCP 会话不存在" });
          return;
        }
        const session = sessions.get(sid)!;
        if (session.token !== token) {
          sendJson(res, 403, { errorCode: "SESSION_TOKEN_MISMATCH", message: "会话与连接凭据不一致" });
          return;
        }
        await session.transport.handleRequest(req, res);
        if (method === "DELETE") {
          sessions.delete(sid);
          await session.server.close().catch(() => undefined);
        }
        return;
      }
      if (method !== "POST") {
        res.setHeader("Allow", "GET, POST, DELETE");
        sendJson(res, 405, { errorCode: "METHOD_NOT_ALLOWED", message: "仅支持 MCP Streamable HTTP" });
        return;
      }
      const parsedBody = await readBody(req);
      if (sid) {
        const session = sessions.get(sid);
        if (!session) {
          sendJson(res, 404, { errorCode: "UNKNOWN_SESSION", message: "MCP 会话不存在" });
          return;
        }
        if (session.token !== token) {
          sendJson(res, 403, { errorCode: "SESSION_TOKEN_MISMATCH", message: "会话与连接凭据不一致" });
          return;
        }
        refreshExternalTools(session.server);
        await session.transport.handleRequest(req, res, parsedBody);
        return;
      }
      if (!isInitializeRequest(parsedBody)) {
        sendJson(res, 400, {
          jsonrpc: "2.0",
          error: { code: -32000, message: "缺少 mcp-session-id 且不是初始化请求" },
          id: null,
        });
        return;
      }
      const server = createDecisionMcpServer(service, token, options.external);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        enableJsonResponse: true,
        onsessioninitialized: (id) => {
          sessions.set(id, { transport, server, token });
        },
      });
      transport.onclose = () => {
        const activeId = transport.sessionId;
        if (activeId) sessions.delete(activeId);
      };
      await server.connect(transport);
      await transport.handleRequest(
        req,
        res,
        parsedBody as unknown as JSONRPCMessage | JSONRPCMessage[],
      );
    } catch (error) {
      if (!res.headersSent) errorResponse(res, error);
      else res.end();
    }
  };

  return createServer((req, res) => {
    void handle(req, res);
  });
}

export function listenMcpHttpServer(options: McpHttpOptions): Promise<RunningMcpHttp> {
  const host = options.host ?? "127.0.0.1";
  const server = createMcpHttpServer(options);
  return new Promise((resolvePromise, reject) => {
    const release = writerLease(options.service.store.saveDir);
    server.once('close',release);
    server.once('error',release);
    server.once("error", reject);
    server.listen(options.port ?? 8765, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : (options.port ?? 8765);
      resolvePromise({
        server,
        port,
        url: `http://${host}:${port}/mcp`,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}
