import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "./helpers.js";
import { createLlmClient, loadSeatAgentConfigs, resolveLlmSettings, type LlmEndpointConfig } from "../src/runtime/agent-config.js";

const messages = [{ role: "user", content: "JSON" }];
function load(extra: object = {}, seat: object = {}) {
  const dir = makeTempDir("llm-config");
  const llmFile = join(dir, "llm.json");
  writeFileSync(llmFile, JSON.stringify({ version: 1, model: "a", api_format: "auto",
    base_url: "https://example.invalid/v1", profiles_file: "seats.json", api_key_file: "key", ...extra }));
  writeFileSync(join(dir, "key"), "fixture-provider-key");
  writeFileSync(join(dir, "seats.json"), JSON.stringify({
    "blue:hq": { token: "fixture-token", ...seat }, "red:hq": { token: "other-token" },
  }));
  return loadSeatAgentConfigs({ llmFile }).llm!;
}

test("默认省略生成参数，按模型和席位覆盖，null 可清除继承值", () => {
  assert.deepEqual(resolveLlmSettings(load(), "blue:hq").parameters, {});
  const config = load({ generation: { temperature: 0.7, top_p: 0.9, max_tokens: 1200 },
    model_routes: { b: { api_format: "responses", context_window: 32000, timeout_ms: 24000,
      generation: { reasoning_effort: "high", temperature: null, max_completion_tokens: 2300 } } },
  }, { model: "b", generation: { top_p: 0, json_mode: true } });
  const blue = resolveLlmSettings(config, "blue:hq");
  assert.equal(blue.contextWindow, 32000);
  assert.equal(blue.timeoutMs, 24000);
  assert.equal(blue.endpoint, "https://example.invalid/v1/responses");
  assert.deepEqual(blue.parameters, { top_p: 0, max_output_tokens: 2300, reasoning: { effort: "high" },
    text: { format: { type: "json_object" } } });
  assert.deepEqual(resolveLlmSettings(config, "red:hq").parameters,
    { temperature: 0.7, top_p: 0.9, max_tokens: 1200 });
  assert.deepEqual(resolveLlmSettings(load({ generation: { max_tokens: 400 } },
    { generation: { max_output_tokens: null } }), "blue:hq").parameters, {});
  assert.equal(resolveLlmSettings(load({ model: "gpt-5" })).apiFormat, "responses");
  assert.equal(resolveLlmSettings(load({ base_url: "https://example.invalid/v1/responses/" })).endpoint,
    "https://example.invalid/v1/responses");
});

test("发送前拒绝冲突、拼错、越界及协议不支持的参数，错误不含凭据和原值", () => {
  for (const extra of [
    { generation: { max_tokens: 20, max_completion_tokens: 30 } }, { generation: { max_tokens: -1 } },
    { generation: { temperature: "PRIVATE_VALUE" } }, { generation: { max_token: 45 } },
    { generation: { top_p: 2 } }, { context_window: 40, generation: { max_tokens: 41 } },
    { api_format: "responses", generation: { thinking: { type: "enabled" } } },
    { base_url: "https://example.invalid/v1/responses", api_format: "chat_completions" },
    { model_concurrency: [{ models: ["a"], max_in_flight: 0 }] },
  ]) {
    assert.throws(() => load(extra), (error: Error) => {
      assert.doesNotMatch(error.message, /PRIVATE_VALUE|fixture-provider-key/);
      return "code" in error && error.code === "INVALID_RUNTIME_INPUT";
    });
  }
});

test("不同席位共享同一组并发名额，请求只包含配置的 Chat 生成参数", async t => {
  let active = 0, peak = 0;
  const bodies: Record<string, unknown>[] = [];
  const server = createServer(async (req, res) => {
    peak = Math.max(++active, peak);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    bodies.push(JSON.parse(raw));
    await new Promise(resolve => setTimeout(resolve, 20));
    active--;
    res.end(JSON.stringify({ choices: [{ message: { content: "{}" } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const llm = load({ base_url: `http://127.0.0.1:${address.port}`,
    model_concurrency: [{ models: ["a", "b"], max_in_flight: 1 }] },
    { model: "b", generation: { max_completion_tokens: 500, temperature: 0, thinking: { type: "disabled" } } });
  await Promise.all([createLlmClient(llm)({ seat: "blue:hq", messages }), createLlmClient(llm)({ seat: "red:hq", messages })]);
  assert.equal(peak, 1);
  assert.deepEqual(bodies, [
    { model: "b", messages, max_completion_tokens: 500, temperature: 0, thinking: { type: "disabled" } },
    { model: "a", messages },
  ]);
});

test("区分供应商截断、空正文、无效 JSON 和未完成，错误不带模型原文", async t => {
  const config: LlmEndpointConfig = load();
  const call = createLlmClient(config);
  let payload: object = {};
  t.mock.method(globalThis, "fetch", async () => Response.json(payload));
  for (const [reply, code] of [
    [{ choices: [{ finish_reason: "length", message: { content: "{}" } }] }, "AGENT_OUTPUT_TRUNCATED"],
    [{ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }, "AGENT_OUTPUT_TRUNCATED"],
    [{ status: "incomplete" }, "AGENT_OUTPUT_INCOMPLETE"],
    [{ choices: [{ message: { content: "" } }] }, "AGENT_EMPTY_OUTPUT"],
    [{ output_text: "PRIVATE_VALUE" }, "AGENT_INVALID_OUTPUT"],
  ] as const) {
    payload = reply;
    await assert.rejects(call({ messages }), (error: Error) => {
      assert.doesNotMatch(error.message, /PRIVATE_VALUE/);
      return "code" in error && error.code === code;
    });
  }
});
