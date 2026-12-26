import type { DecisionRuntimeService } from "./service.js";
import type { Principal } from "./types.js";
import type { SeatId } from "../model/types.js";
import { restrictToolPrincipal } from "./auth.js";
import { RuntimeError } from "./errors.js";
import {
  SHARED_TOOL_BY_NAME,
  SHARED_TOOL_DEFINITIONS,
  jsonSchemaForSharedTool,
  sharedToolInputSchema,
  type SharedToolDefinition,
} from "./shared-tools.js";
import type { ModelToolDefinition } from "./llm-client.js";

export interface CommandToolBudget {
  maxModelRequests: number;
  maxToolCalls: number;
  maxToolResultBytes: number;
  maxDurationMs: number;
}

export const DEFAULT_COMMAND_TOOL_BUDGET: CommandToolBudget = {
  maxModelRequests: Infinity,
  maxToolCalls: 8,
  maxToolResultBytes: 32 * 1024,
  maxDurationMs: 60_000,
};

export function resolveCommandToolBudget(input?: Partial<CommandToolBudget>): CommandToolBudget {
  const merged = { ...DEFAULT_COMMAND_TOOL_BUDGET, ...(input ?? {}) };
  const valid = (value: unknown, min: number) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= min
      ? value
      : undefined;
  const maxModelRequests = merged.maxModelRequests === Infinity ? Infinity : valid(merged.maxModelRequests, 1);
  const maxToolCalls = valid(merged.maxToolCalls, 0);
  const maxToolResultBytes = valid(merged.maxToolResultBytes, 1);
  const maxDurationMs = valid(merged.maxDurationMs, 1);
  if (
    maxModelRequests === undefined ||
    maxToolCalls === undefined ||
    maxToolResultBytes === undefined ||
    maxDurationMs === undefined
  ) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "共享工具预算配置无效");
  }
  return { maxModelRequests, maxToolCalls, maxToolResultBytes, maxDurationMs };
}

export interface ToolExecutionStats {
  toolCalls: number;
  toolResultBytes: number;
  toolErrors: number;
}

export interface ToolExecutionResult {
  ok: true;
  result: unknown;
  bytes: number;
}
export interface ToolExecutionError {
  ok: false;
  errorCode: string;
  message: string;
  bytes: number;
}

const SEAT_SCOPED_OPTIONAL = new Set([
  "seat_briefing",
  "recon_receipt",
  "command_intent_review",
  "command_preview_group",
  "formation_query",
  "place_query",
  "rules_query",
]);

export class AgentToolRuntime {
  readonly stats: ToolExecutionStats = { toolCalls: 0, toolResultBytes: 0, toolErrors: 0 };
  private readonly budget: CommandToolBudget;
  private readonly principal: Principal;
  private readonly allowedSeats?: Set<SeatId>;

  constructor(private readonly options: {
    service: DecisionRuntimeService;
    principal: Principal;
    allowedSeats?: readonly SeatId[];
    budget: CommandToolBudget;
  }) {
    this.budget = options.budget;
    if (options.allowedSeats) this.allowedSeats = new Set(options.allowedSeats);
    this.principal = this.allowedSeats
      ? restrictToolPrincipal(options.principal, this.allowedSeats)
      : options.principal;
  }

  definitions(): SharedToolDefinition[] {
    return [...SHARED_TOOL_DEFINITIONS];
  }

  modelTools(): ModelToolDefinition[] {
    return SHARED_TOOL_DEFINITIONS.map((definition) => ({
      name: definition.name,
      description: definition.description,
      parameters: jsonSchemaForSharedTool(definition),
    }));
  }

  private scopedArgs(
    definition: SharedToolDefinition,
    rawArgs: Record<string, unknown>,
  ): Record<string, unknown> {
    const args = { ...rawArgs };
    if (typeof args.seat === "string") {
      if (this.allowedSeats && !this.allowedSeats.has(args.seat as SeatId)) {
        throw new RuntimeError("PERMISSION_DENIED", "当前任务范围无权查询该席位", {
          seat: args.seat,
        });
      }
      return args;
    }
    if (
      this.allowedSeats &&
      this.allowedSeats.size === 1 &&
      SEAT_SCOPED_OPTIONAL.has(definition.name)
    ) {
      args.seat = [...this.allowedSeats][0];
    }
    return args;
  }


  recordArgumentError(errorCode: string, message: string): ToolExecutionError {
    if (this.stats.toolCalls >= this.budget.maxToolCalls) {
      throw new RuntimeError("AGENT_TOOL_CALL_BUDGET_EXCEEDED", "模型工具调用次数超过预算");
    }
    this.stats.toolCalls += 1;
    this.stats.toolErrors += 1;
    const bytes = Buffer.byteLength(JSON.stringify({ errorCode, message }), "utf8");
    this.recordBytes(bytes);
    return { ok: false, errorCode, message, bytes };
  }

  async execute(name: string, rawArgs: unknown): Promise<ToolExecutionResult | ToolExecutionError> {
    if (this.stats.toolCalls >= this.budget.maxToolCalls) {
      throw new RuntimeError("AGENT_TOOL_CALL_BUDGET_EXCEEDED", "模型工具调用次数超过预算");
    }
    this.stats.toolCalls += 1;
    const fail = (errorCode: string, message: string): ToolExecutionError => {
      this.stats.toolErrors += 1;
      const bytes = Buffer.byteLength(JSON.stringify({ errorCode, message }), "utf8");
      return { ok: false, errorCode, message, bytes };
    };
    const definition = SHARED_TOOL_BY_NAME.get(name);
    if (!definition || definition.access !== "read") {
      const error = fail("UNKNOWN_TOOL", "模型请求了未注册或不可用的工具");
      this.recordBytes(error.bytes);
      return error;
    }
    if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
      const error = fail("INVALID_TOOL_ARGUMENTS", "工具参数必须为对象");
      this.recordBytes(error.bytes);
      return error;
    }
    const parsed = sharedToolInputSchema(definition).safeParse(rawArgs);
    if (!parsed.success) {
      const error = fail("INVALID_TOOL_ARGUMENTS", "工具参数未通过校验");
      this.recordBytes(error.bytes);
      return error;
    }
    let args: Record<string, unknown>;
    try {
      args = this.scopedArgs(definition, parsed.data as Record<string, unknown>);
    } catch (error) {
      const runtime = error instanceof RuntimeError ? error : new RuntimeError("PERMISSION_DENIED", "工具调用被拒绝");
      const failure = fail(runtime.code, runtime.message);
      this.recordBytes(failure.bytes);
      return failure;
    }
    try {
      const result = await definition.execute(this.options.service, this.principal, args);
      const bytes = Buffer.byteLength(JSON.stringify(result ?? null), "utf8");
      if (this.stats.toolResultBytes + bytes > this.budget.maxToolResultBytes) {
        throw new RuntimeError("AGENT_TOOL_RESULT_BUDGET_EXCEEDED", "工具返回结果累计超过预算");
      }
      this.recordBytes(bytes);
      return { ok: true, result, bytes };
    } catch (error) {
      if (error instanceof RuntimeError && error.code === "AGENT_TOOL_RESULT_BUDGET_EXCEEDED") {
        throw error;
      }
      const runtime =
        error instanceof RuntimeError
          ? error
          : new RuntimeError("TOOL_FAILED", "工具执行失败");
      const failure = fail(runtime.code, runtime.message);
      this.recordBytes(failure.bytes);
      return failure;
    }
  }

  private recordBytes(bytes: number): void {
    this.stats.toolResultBytes += bytes;
    if (this.stats.toolResultBytes > this.budget.maxToolResultBytes) {
      throw new RuntimeError("AGENT_TOOL_RESULT_BUDGET_EXCEEDED", "工具返回结果累计超过预算");
    }
  }
}
