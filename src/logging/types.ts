export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogResult =
  | "started"
  | "ok"
  | "completed"
  | "failed"
  | "rejected"
  | "duplicate"
  | "recovered"
  | "ignored";

export interface LogSummary {
  [key: string]: string | number | boolean;
}

export interface LogFields {
  operation?: string;
  result?: LogResult;
  campaignId?: string;
  gameHour?: number;
  trialId?: string;
  phase?: string;
  conflictPhase?: string;
  durationMs?: number;
  counts?: LogSummary;
  errorCode?: string;
  message?: string;
  /** 仅在调试开关打开时保留白名单内的逐单位/份额标识。 */
  debug?: LogSummary;
}

export interface LogRecord {
  ts: string;
  level: LogLevel;
  event: string;
  operation: string;
  result: string;
  campaignId?: string;
  gameHour?: number;
  trialId?: string;
  phase?: string;
  conflictPhase?: string;
  durationMs?: number;
  counts?: LogSummary;
  errorCode?: string;
  message?: string;
  debug?: LogSummary;
  truncated?: boolean;
}

export interface LogWriteResult {
  ok: boolean;
  errorCode?: "LOG_WRITE_FAILED";
}

export interface LogSink {
  write(record: LogRecord): LogWriteResult;
}

export interface LoggerOptions {
  sink: LogSink;
  level?: LogLevel;
  /** 逐单位细节开关；默认关闭，仅在显式打开时保留 debug 白名单字段。 */
  debug?: boolean;
  now?: () => string;
  onFailure?: (failure: { errorCode: string; event: string }) => void;
}
