import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createOpenAiCompatibleModel } from "../src/runtime/agent-config.js";
import { DeliberationExecutor } from "../src/runtime/agent-executor.js";
import { setupRuntime } from "./runtime-helpers.js";

for (const apiFormat of ["chat_completions", "responses"]) {
  test(`本机模拟 ${apiFormat} 接口按席选模，分别请求研判和交单`, async (t) => {
    const { service, host } = setupRuntime(`agent-${apiFormat}`);
    const seat = apiFormat === "responses" ? "blue:hq" : "blue:fulda";
    const dm = service.assignParticipant(host, {
      operationId: "appoint", displayName: "测试席", kind: "agent", role: "dm", seat,
    });
    service.openRound(host, { operationId: "open" });
    const calls: Array<{ url?: string; body: string }> = [];
    const responses = apiFormat === "responses";
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      calls.push({ url: req.url, body });
      const text = JSON.stringify(calls.length === 1 ? { complete: true, memo: "已核对" }
        : { candidate: { kind: "none" }, submit: true });
      res.end(JSON.stringify(responses ? { output: [{ type: "message", content: [{ type: "output_text", text }] }] }
        : { choices: [{ message: { content: text } }] }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => { server.closeAllConnections(); server.close(); });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const model = createOpenAiCompatibleModel({ baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiFormat, model: "default", apiKey: "test-only", concurrency: [] });
    const executor = new DeliberationExecutor({ service, model,
      seats: [{ seat, token: dm.credential!, model: "seat-choice" }] });
    const run = await executor.runStage({ stage: "recon" });
    assert.equal(run.counts.completed, 1);
    assert.equal(calls.length, 2);
    for (const [i, call] of calls.entries()) {
      assert.equal(call.url, responses ? "/v1/responses" : "/v1/chat/completions");
      assert.ok(!call.body.includes(dm.credential!));
      const body = JSON.parse(call.body);
      assert.equal(body.model, "seat-choice");
      const messages = responses ? body.input : body.messages;
      if (seat === "blue:hq") assert.match(messages[0].content, /总部地面待命/);
      else {
        assert.match(messages[0].content, /必须省略 airOrders/);
        assert.doesNotMatch(messages[0].content, /空数组表示不出动/);
      }
      const context = JSON.parse(messages[1].content);
      assert.equal(context.mode, i === 0 ? "deliberate" : "decide");
      if (i === 1) assert.equal(context.activity.seats[0].memo, "已核对");
    }
  });
}
