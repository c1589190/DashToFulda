import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createOpenAiCompatibleModel,
  loadSeatAgentConfigs,
} from "../src/runtime/agent-config.js";
import { makeTempDir } from "./helpers.js";

test("按席位加载模型配置与独立连接凭据，不暴露模型密钥", () => {
  const dir = makeTempDir("dm-agent-config");
  mkdirSync(join(dir, "credentials"), { recursive: true });
  writeFileSync(join(dir, "credentials", "blue-fulda.token"), "blue-fulda-token-123\n");
  writeFileSync(join(dir, "credentials", "red-fulda.token"), "red-fulda-token-456\n");
  writeFileSync(join(dir, "provider.key"), "provider-secret-key-789\n");
  writeFileSync(
    join(dir, "profiles.json"),
    JSON.stringify({
      "blue:fulda": {
        participantId: "dm-blue-fulda",
        displayName: "蓝方富尔达",
        model: "offline-a",
        token_file: "credentials/blue-fulda.token",
      },
      "red:fulda": {
        participantId: "dm-red-fulda",
        displayName: "红方富尔达",
        model: "offline-b",
        token_file: "credentials/red-fulda.token",
      },
      invalid: { participantId: "ignored" },
    }),
  );
  writeFileSync(
    join(dir, "llm.json"),
    JSON.stringify({
      base_url: "http://127.0.0.1:1",
      api_format: "auto",
      api_key_file: "provider.key",
      model: "offline-a",
      model_concurrency: [{ models: ["offline-a"], max_in_flight: 3 }],
    }),
  );
  const loaded = loadSeatAgentConfigs({
    profilesFile: join(dir, "profiles.json"),
    llmFile: join(dir, "llm.json"),
  });
  assert.equal(loaded.seats.length, 2);
  const blue = loaded.seats.find((item) => item.seat === "blue:fulda")!;
  assert.equal(blue.participantId, "dm-blue-fulda");
  assert.equal(blue.token, "blue-fulda-token-123");
  assert.equal(blue.model, "offline-a");
  assert.notEqual(loaded.seats[0]?.token, loaded.seats[1]?.token);
  assert.equal(loaded.llm?.baseUrl, "http://127.0.0.1:1");
  assert.equal(loaded.llm?.concurrency[0]?.maxInFlight, 3);
  assert.equal(JSON.stringify(loaded.seats).includes("provider-secret-key-789"), false);
  const adapter = createOpenAiCompatibleModel(loaded.llm!);
  assert.equal(adapter.name?.startsWith("http:"), true);
  const filtered = loadSeatAgentConfigs({
    profilesFile: join(dir, "profiles.json"),
    seatFilter: ["red:fulda"],
  });
  assert.deepEqual(filtered.seats.map((item) => item.seat), ["red:fulda"]);
  assert.equal(filtered.llm, undefined);
});
