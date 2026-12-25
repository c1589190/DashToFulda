import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { writeCombatManifest } from "../src/storage/combat-resources.js";
import type { OrderActionCandidateInput } from "../src/runtime/intake-build.js";
import type { TacticBinding } from "../src/tactics/binding.js";
import { openOrdersStage, setupRuntime } from "./runtime-helpers.js";

const tacticRules = JSON.parse(readFileSync("tests/fixtures/tactics-r2.json", "utf8"));
const seat = "blue:fulda" as const;

test("R2 收单在原事项计算绑定，改卡与撤权使旧确认稿过期，冻结不追随上级改版", () => {
  const env = setupRuntime("tactic-intake", { configureOpening: (saveDir, state) => {
    state.combatRules = writeCombatManifest(saveDir, { schemaVersion: 1, version: "R2", synthetic: true, components: [],
      rules: { tactics: tacticRules, tacticOrders: { "blue-11acr": { default: "infantry-first" }, "blue-3ad": { mandatory: "balanced" } } } });
  } });
  const { host, service } = openOrdersStage(env);
  const dm = env.principals[seat]!, hq = env.principals["blue:hq"]!, opponent = env.principals["red:hq"]!;
  const cardSentinel = "synthetic-source-must-not-be-logged";
  const edit = (version: number, operationId = `publish-tactic-${version}`) => ({ operationId,
    expectedVersion: service.store.readCampaign()!.version, seat: "blue:hq" as const, nodeId: "blue-command",
    choice: { source: { id: cardSentinel, version, priority: ["armor"] }, sharedWith: [seat] } });
  assert.throws(() => service.setCommandTactic(opponent, edit(1, "unauthorized")), { code: "PERMISSION_DENIED" });
  service.setCommandTactic(hq, edit(1));
  const order: OrderActionCandidateInput = { kind: "command", units: ["blue-11acr", "blue-3ad"], actions: [
    { actionId: "move", type: "move", targetUnit: "blue-11acr", parameters: { tacticBinding: { version: 999 } } },
    { actionId: "hold", type: "hold", targetUnit: "blue-3ad", parameters: { tacticSelection: { preset: "armor-first" } } },
  ] };
  const record = (operationId: string, previous?: { intakeId: string; version: number }, candidate = order) => service.actionRecord(dm, {
    operationId, stage: "orders", seat, candidate,
    ...(previous ? { intakeId: previous.intakeId, expectedVersion: previous.version } : {}),
  });
  const binding = (draft: ReturnType<typeof record>, index: number) => (service.store.readRound(0)!.intake[draft.intakeId]!
    .versions.find(row => row.version === draft.version)!.candidate as unknown as OrderActionCandidateInput)
    .actions![index]!.parameters!.tacticBinding as TacticBinding;
  const confirm = (draft: ReturnType<typeof record>, operationId: string) => service.actionConfirm(dm, {
    operationId, intakeId: draft.intakeId, expectedVersion: draft.version, contentDigest: draft.contentDigest,
  });
  const first = record("order-v1");
  assert.equal(binding(first, 0).source, "superior");
  assert.equal(binding(first, 0).version, 1);
  assert.equal(binding(first, 1).source, "mandatory");
  service.setCommandTactic(hq, edit(2));
  assert.throws(() => confirm(first, "stale-v1"), { code: "STALE_CONFIRMATION" });
  const second = record("order-v2", first);
  assert.equal(binding(second, 0).version, 2);
  service.revokeParticipant(host, { operationId: "revoke-hq", participantId: hq.participantId });
  assert.throws(() => confirm(second, "stale-v2"), { code: "STALE_CONFIRMATION" });
  const third = record("order-v3", second);
  assert.equal(binding(third, 0).source, "formation");
  assert.equal(binding(third, 0).preset, "infantry-first");
  const explicit = structuredClone(order);
  explicit.actions![0]!.parameters = { tacticSelection: { preset: "preserve" } };
  const fourth = record("order-v4", third, explicit);
  assert.equal(binding(fourth, 0).source, "explicit");
  const setLocal = (preset: string) => service.setCommandTactic(dm, {
    operationId: `set-local-${preset}`, expectedVersion: service.store.readCampaign()!.version,
    seat, nodeId: "blue-central-hq", choice: { preset },
  });
  setLocal("armor-first");
  const fifth = record("order-v5", fourth);
  assert.equal(binding(fifth, 0).source, "superior");
  assert.equal(binding(fifth, 0).preset, "armor-first");
  confirm(fifth, "confirm-v5");
  setLocal("preserve");
  service.assignParticipant(host, { operationId: "replace-hq", participantId: "new-blue-hq", displayName: "HQ",
    kind: "human", role: "dm", seat: "blue:hq", credential: "synthetic-hq-after-revocation" });
  for (const other of env.scenario.meta.seats.filter(other => other !== seat)) {
    const principal = other === "blue:hq" ? service.authenticate("synthetic-hq-after-revocation") : env.principals[other]!;
    const row = service.actionRecord(principal, { operationId: `hold-${other}`, stage: "orders", seat: other,
      candidate: { kind: "hold", units: [] } });
    service.actionConfirm(principal, { operationId: `confirm-${other}`, intakeId: row.intakeId, expectedVersion: row.version });
  }
  const restarted = env.restart();
  restarted.freezeOrders(host, { operationId: "freeze-tactics" });
  const actions = restarted.store.readRound(0)!.frozenOrders!.decisions[seat].actions!;
  assert.equal(actions.length, 2);
  assert.equal((actions[0]!.parameters?.tacticBinding as TacticBinding).preset, "armor-first");
  assert.equal((actions[1]!.parameters?.tacticBinding as TacticBinding).preset, "balanced");
  assert.doesNotMatch(JSON.stringify(env.sink), new RegExp(cardSentinel));
});
