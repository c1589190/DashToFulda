import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { loadScenario, materializeScenarioOrders } from "../src/scenario/index.js";
import {
  OrderError,
  confirmCandidate,
  freezeOrders,
  prepareCandidate,
  verifyFrozenOrders,
  type OrderCandidate,
  type OrderConfirmation,
} from "../src/orders/index.js";
import { Logger } from "../src/logging/index.js";
import { MemorySink } from "./helpers.js";

function scenarioSetup(): {
  state: ReturnType<typeof loadScenario>["openingState"];
  candidates: OrderCandidate[];
  confirmations: OrderConfirmation[];
} {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const materialized = materializeScenarioOrders(scenario.rounds[0]!);
  return {
    state: scenario.openingState,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
  };
}

function freezeInput(setup: ReturnType<typeof scenarioSetup>) {
  return {
    campaignId: setup.state.campaignId,
    turn: setup.state.hour,
    candidates: setup.candidates,
    confirmations: setup.confirmations,
    tree: setup.state.formations,
    assignments: setup.state.commandAssignments,
  };
}

test("2.3 GA 候选、DM 确认、六席冻结与不可变原令", () => {
  const scenario = loadScenario(resolve(process.cwd(), "assets"));
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  const materialized = materializeScenarioOrders(scenario.rounds[0]!, logger);
  const setup = {
    state: scenario.openingState,
    candidates: materialized.candidates,
    confirmations: materialized.confirmations,
  };
  const candidate = prepareCandidate(
    {
      id: "extra-red-northag",
      campaignId: setup.state.campaignId,
      turn: 0,
      seat: "red:northag",
      kind: "command",
      units: ["red-northag-regiment"],
      text: "PRIVATE_SHOULD_NOT_LOG",
    },
    { id: "ga-red-northag", role: "ga", seat: "red:northag" },
    logger,
  );
  assert.equal(candidate.preparedBy.role, "ga");
  assert.throws(
    () =>
      prepareCandidate(
        {
          id: "bad-ga-other-seat",
          campaignId: setup.state.campaignId,
          turn: 0,
          seat: "blue:fulda",
          kind: "hold",
          units: [],
        },
        { id: "ga-red-northag", role: "ga", seat: "red:northag" },
        logger,
      ),
    (error: unknown) => error instanceof OrderError && error.code === "INVALID_ACTOR",
  );
  assert.throws(
    () =>
      confirmCandidate(
        candidate,
        {
          candidateId: candidate.id,
          confirmedBy: { id: "ga-red-northag", role: "ga", seat: "red:northag" },
          decision: "confirm",
        },
        logger,
      ),
    (error: unknown) => error instanceof OrderError && error.code === "GA_CANNOT_CONFIRM",
  );
  assert.throws(
    () =>
      confirmCandidate(
        candidate,
        {
          candidateId: candidate.id,
          confirmedBy: { id: "dm-blue-fulda", role: "dm", seat: "blue:fulda" },
          decision: "confirm",
        },
        logger,
      ),
    (error: unknown) => error instanceof OrderError && error.code === "UNAUTHORIZED_CONFIRMATION",
  );

  const frozen = freezeOrders(freezeInput(setup), logger);
  assert.equal(Object.keys(frozen.decisions).length, 6);
  assert.equal(frozen.decisions["red:hq"]?.kind, "hold");
  assert.equal(frozen.decisions["blue:hq"]?.kind, "hold");
  verifyFrozenOrders(frozen);
  const digest = frozen.digest;
  assert.throws(() => {
    (frozen.decisions["red:fulda"] as { units: string[] }).units.push("tamper");
  }, TypeError);
  assert.throws(() => {
    (frozen as { digest: string }).digest = "tampered";
  }, TypeError);
  verifyFrozenOrders(frozen);
  assert.equal(frozen.digest, digest);
  assert.equal(frozen.decisions["red:fulda"]?.units.length, 2);
  const events = sink.records.map((record) => record.event);
  assert.equal(events.includes("orders.candidate_prepared"), true);
  assert.equal(events.includes("orders.confirmed"), true);
  assert.equal(events.includes("orders.frozen"), true);
  const serialized = JSON.stringify(sink.records);
  assert.equal(serialized.includes("PRIVATE_ORDER_R0"), false);
  assert.equal(serialized.includes("PRIVATE_SHOULD_NOT_LOG"), false);
});

test("2.3 拒绝缺席、只有候选、越权、过期命令与非法维持现状", () => {
  const setup = scenarioSetup();
  const base = freezeInput(setup);

  const onlyGaSetup = scenarioSetup();
  onlyGaSetup.confirmations = onlyGaSetup.confirmations.filter(
    (item) => item.candidateId !== "r0-blue-hq",
  );
  assert.throws(
    () => freezeOrders(freezeInput(onlyGaSetup)),
    (error: unknown) =>
      error instanceof OrderError &&
      error.code === "SEAT_UNCONFIRMED" &&
      error.seat === "blue:hq",
  );

  const absentSetup = scenarioSetup();
  absentSetup.candidates = absentSetup.candidates.filter(
    (item) => item.seat !== "red:hq",
  );
  absentSetup.confirmations = absentSetup.confirmations.filter(
    (item) => item.candidateId !== "r0-red-hq",
  );
  assert.throws(
    () => freezeOrders(freezeInput(absentSetup)),
    (error: unknown) =>
      error instanceof OrderError &&
      error.code === "MISSING_SEAT_DECISION" &&
      error.seat === "red:hq",
  );

  const overreachSetup = scenarioSetup();
  const redFulda = overreachSetup.candidates.find((item) => item.id === "r0-red-fulda");
  assert.ok(redFulda);
  redFulda.units = ["blue-11acr"];
  assert.throws(
    () => freezeOrders(freezeInput(overreachSetup)),
    (error: unknown) => error instanceof OrderError && error.code === "ORDER_UNAUTHORIZED",
  );

  const staleSetup = scenarioSetup();
  const staleCandidate = staleSetup.candidates.find((item) => item.id === "r0-blue-fulda");
  assert.ok(staleCandidate);
  staleCandidate.turn = 4;
  assert.throws(
    () => freezeOrders(freezeInput(staleSetup)),
    (error: unknown) => error instanceof OrderError && error.code === "STALE_ROUND",
  );

  const expiredSetup = scenarioSetup();
  const expired = expiredSetup.candidates.find((item) => item.id === "r0-blue-northag");
  assert.ok(expired);
  expired.expiresAtHour = 0;
  assert.throws(
    () => freezeOrders(freezeInput(expiredSetup)),
    (error: unknown) => error instanceof OrderError && error.code === "ORDER_EXPIRED",
  );

  const holdUnitsSetup = scenarioSetup();
  const hold = holdUnitsSetup.candidates.find((item) => item.id === "r0-red-hq");
  assert.ok(hold);
  hold.units = ["red-1st-armor"];
  assert.throws(
    () => freezeOrders(freezeInput(holdUnitsSetup)),
    (error: unknown) => error instanceof OrderError && error.code === "HOLD_WITH_UNITS",
  );

  const unknownSetup = scenarioSetup();
  const unknown = unknownSetup.candidates.find((item) => item.id === "r0-red-fulda");
  assert.ok(unknown);
  unknown.units = ["no-such-unit"];
  assert.throws(
    () => freezeOrders(freezeInput(unknownSetup)),
    (error: unknown) => error instanceof OrderError && error.code === "UNKNOWN_UNIT",
  );

  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  assert.throws(() => freezeOrders(freezeInput(onlyGaSetup), logger));
  const rejected = sink.records.find((record) => record.event === "orders.freeze_rejected");
  assert.ok(rejected);
  assert.equal(rejected.errorCode, "SEAT_UNCONFIRMED");
  assert.equal(rejected.result, "rejected");
  assert.equal(JSON.stringify(sink.records).includes("PRIVATE_ORDER_R0"), false);
  // 重新确认冻结输入本身未被错误路径修改。
  assert.equal(base.candidates.length, 6);
});
