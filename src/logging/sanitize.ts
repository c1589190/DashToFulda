const SENSITIVE_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[^\s,;]+/gi, "[REDACTED_TOKEN]"],
  [/\b(?:token|api[_-]?key|password|passwd|secret|credential)(?:\s*[:=]\s*|\s+)[^\s,;]+/gi, "[REDACTED]"],
  [/\b(?:privateOrder|orderText|modelConversation|messages|fullBoard|guidance|credential)\b\s*[:=]?\s*[^\n,;]+/gi, "[REDACTED]"],
  [/(?:私令|令文|口令|凭据|模型原文|模型对话|完整盘面|整份盘面)(?:\s*[:：=]\s*)?[^\n]*/g, "[REDACTED]"],
  [/PRIVATE_[A-Z0-9_]+/g, "[REDACTED]"],
  [/SECRET_[A-Z0-9_]+/g, "[REDACTED]"],
];

const SENSITIVE_COUNT_KEY = /order|text|board|guidance|credential|token|secret|password|message|conversation|private|payload|draft|prompt|content/i;

const MAX_MESSAGE_CHARS = 240;
const MAX_DEBUG_ENTRIES = 12;

export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ");
}

export function redactText(value: string): string {
  let text = stripControlChars(value);
  for (const [pattern, replacement] of SENSITIVE_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  if (text.length > MAX_MESSAGE_CHARS) {
    text = `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…`;
  }
  return text.trim();
}

export function safeIdentifier(value: string, fallback: string, maxLength = 64): string {
  const cleaned = value.trim();
  if (!/^[A-Za-z0-9_.:-]+$/.test(cleaned)) {
    return fallback;
  }
  return cleaned.slice(0, maxLength);
}

export function safeErrorCode(value: string): string {
  if (/^[A-Z][A-Z0-9_]{0,63}$/.test(value)) {
    return value;
  }
  return "UNKNOWN_ERROR";
}

export function safeErrorMessage(value: string): string {
  return redactText(value);
}

export function sanitizeCounts(
  input: Record<string, unknown> | undefined,
): Record<string, string | number | boolean> | undefined {
  if (!input) {
    return undefined;
  }
  const output: Record<string, string | number | boolean> = {};
  let kept = 0;
  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (kept >= MAX_DEBUG_ENTRIES) {
      break;
    }
    const key = safeIdentifier(rawKey, "");
    if (!key || SENSITIVE_COUNT_KEY.test(key)) {
      continue;
    }
    if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
      output[key] = rawValue;
    } else if (typeof rawValue === "boolean") {
      output[key] = rawValue;
    } else if (typeof rawValue === "string") {
      output[key] = redactText(rawValue).slice(0, 80);
    } else {
      continue;
    }
    kept += 1;
  }
  return Object.keys(output).length > 0 ? output : undefined;
}
