import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { RuntimeError, toRuntimeError } from "../runtime/errors.js";
import type { Principal } from "../runtime/types.js";

export type ToolRunner = <T>(task: (principal: Principal) => T | Promise<T>) => Promise<CallToolResult>;

export function makeToolRunner(
  service: DecisionRuntimeService,
  token: string | undefined,
): ToolRunner {
  return async <T>(task: (principal: Principal) => T | Promise<T>): Promise<CallToolResult> => {
    try {
      if (!token) {
        throw new RuntimeError("AUTH_REQUIRED", "缺少连接身份凭据");
      }
      const principal = service.authenticate(token);
      const result = await task(principal);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } catch (error) {
      const runtime = toRuntimeError(error, "TOOL_FAILED");
      const payload = {
        ok: false,
        errorCode: runtime.code,
        message: runtime.message,
        ...(runtime.details ? { details: runtime.details } : {}),
      };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(payload) }],
      };
    }
  };
}
