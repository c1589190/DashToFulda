# LLM 配置管理

`npm run llm:check` 离线检查 `.runtime/dm/llm.json` 和它引用的席位文件。也可执行 `npm run llm:check -- 路径/llm.json 路径/profiles.json`。输出只列出席位、模型、协议、请求超时、声明的上下文窗口、模型组并发上限和实际生成参数。`parameters` 为空对象表示全部采用供应商默认值。修改配置后需重新加载执行器。

## 本机配置

下面的 `llm.json` 示例与当前六席配置结构一致。地址为占位符。密钥可选 `api_key_file` 或 `api_key_env`，兼容旧的 `api_key`，三者只能选一项。相对路径以引用它的 JSON 文件为基准。密钥、席位令牌和本机配置留在 Git 忽略目录中。

```json
{
  "version": 1,
  "base_url": "https://relay.example/v1",
  "api_key_file": "provider.key",
  "api_format": "auto",
  "model": "deepseek-flash",
  "profiles_file": "profiles.json",
  "model_concurrency": [{"models": ["deepseek-flash"], "max_in_flight": 5}]
}
```

`profiles.json` 以席位编号为键，每席使用独立的应用服务令牌。以下示例为蓝方总部单独启用 JSON 模式。

```json
{
  "blue:hq": {
    "participantId": "dm-blue-hq",
    "token_file": "credentials/dm-blue-hq.token",
    "generation": {"json_mode": true}
  }
}
```

## 按模型与席位覆盖

先选择席位指定的 `model`，未指定时使用全局模型。`api_format`、`timeout_ms` 和 `generation` 按全局、`model_routes[模型名]`、席位的顺序覆盖。`generation` 逐字段合并，用 `null` 清除继承的值。模型调用次数、研判步数和通信等待时间由执行器管理。

以下片段可合并进 `llm.json` 顶层，展示如何为一个模型显式配置输出额度。数值仅为示例。只填写中转站和所选模型支持的参数。

```json
{
  "model_routes": {
    "example-model": {
      "api_format": "responses",
      "context_window": 128000,
      "timeout_ms": 90000,
      "generation": {"max_output_tokens": 8192, "reasoning_effort": "medium"}
    }
  }
}
```

| 配置 | 行为 |
|---|---|
| `api_format` | `auto` 优先识别 URL 末尾的完整接口路径。其次对 GPT、Codex、o1/o3/o4 系列使用 Responses，其他使用 Chat Completions。可指定 `chat_completions` 或 `responses`。仅支持非流式 JSON。 |
| `max_tokens`、`max_completion_tokens`、`max_output_tokens` | 同一层只能选一个，覆盖上层的整个额度组。Responses 使用 `max_output_tokens`。Chat 保留 `max_tokens` 或使用 `max_completion_tokens`。省略时不发送限额。 |
| `temperature`、`top_p` | 仅发送显式配置，保留零值。 |
| `reasoning_effort`、`thinking` | Responses 将前者映射到 `reasoning.effort`。Chat 可传前者和供应商支持的 `thinking` 对象，例如 `{"type":"disabled"}`。 |
| `json_mode` | 启用后按协议传 `response_format` 或 `text.format`。即使省略，DM 仍要求模型返回 JSON 对象。 |
| `context_window` | 全局或模型声明。校验显式输出额度不超过该值，不自动裁剪输入或推算剩余 token。 |
| `timeout_ms` | HTTP 请求超时，默认 60 秒，从获得模型并发名额后计时。 |
| `model_concurrency` | 同一进程内共用同一个已加载配置对象的客户端共享分组上限。一个模型只能属于一个组。执行器也可限制同时工作的席位数。 |

## 调用与诊断

正式席位适配器 `createOpenAiCompatibleModel` 和自定义模拟脚本共用 `createLlmClient`。从 `src/runtime/index.ts` 导入，调用 `loadSeatAgentConfigs({ llmFile })` 后复用返回的 `llm` 对象。仅加载配置不会联网。不要把完整配置、请求正文、响应原文或凭据写入日志。

供应商明确报告达到长度上限时返回 `AGENT_OUTPUT_TRUNCATED`。其他未完成状态、空正文、JSON 无效和请求超时分别返回 `AGENT_OUTPUT_INCOMPLETE`、`AGENT_EMPTY_OUTPUT`、`AGENT_INVALID_OUTPUT`、`AGENT_MODEL_TIMEOUT`。不会自动调高额度或重试。
