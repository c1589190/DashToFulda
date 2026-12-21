import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { SHARED_TOOL_DEFINITIONS } from "../runtime/shared-tools.js";
import type { ToolRunner } from "./runner.js";

export function registerSharedTools(
  server: McpServer,
  run: ToolRunner,
  service: DecisionRuntimeService,
) {
  for (const definition of SHARED_TOOL_DEFINITIONS) {
    server.registerTool(
      definition.name,
      {
        description: definition.description,
        inputSchema: definition.input,
      },
      async (args) =>
        run((principal) =>
          definition.execute(service, principal, args as Record<string, unknown>),
        ),
    );
  }
}
