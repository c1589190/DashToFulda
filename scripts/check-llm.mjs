import { loadSeatAgentConfigs, resolveLlmSettings, createLlmClient } from "../dist/src/runtime/agent-config.js";
import { RuntimeError } from "../dist/src/runtime/errors.js";

try {
  const { llm, seats } = loadSeatAgentConfigs({
    llmFile: process.argv[2] ?? ".runtime/dm/llm.json",
    profilesFile: process.argv[3],
  });
  // 初始化并发组，检查重复配置，不发送请求。
  createLlmClient(llm);
  const results = seats.map(({ seat }) => {
    const { model, apiFormat, timeoutMs, contextWindow, parameters } = resolveLlmSettings(llm, seat);
    const group = llm.concurrency.find(item => item.models.includes(model));
    return { seat, model, apiFormat, timeoutMs, contextWindow: contextWindow ?? null,
      groupMaxInFlight: group?.maxInFlight ?? null, parameters };
  });
  console.log(JSON.stringify(results, null, 2));
} catch (error) {
  console.error(error instanceof RuntimeError ? error.message : "读取模型配置失败");
  process.exitCode = 1;
}
