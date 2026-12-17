import test from "node:test";
import assert from "node:assert/strict";
import { Logger } from "../src/logging/index.js";
import {
  computeResultDigest,
  signTrial,
  verifySignature,
} from "../src/simulation/signing.js";
import { SigningError } from "../src/storage/errors.js";
import { commitTrial } from "../src/storage/commit.js";
import {
  initializeStore,
  loadPublishedChain,
  readCurrentPointer,
} from "../src/storage/campaign-store.js";
import type { TrialResult } from "../src/simulation/types.js";
import { MemorySink, makeTempDir } from "./helpers.js";
import { buildSignedRound } from "./round-fixture.js";

test("3.3 GM 签署摘要排除诊断与运行标识，篡改与旧签署被拒绝", () => {
  const built = buildSignedRound(0);
  const scenario = built.scenario;
  const { result, signature } = built;
  assert.equal(signature.role, "gm");
  const signSink = new MemorySink();
  const signLogger = new Logger({ sink: signSink, level: "info" });
  const loggedSignature = signTrial(
    result,
    { id: "gm-log", role: "gm" },
    () => "2026-01-01T00:00:00.000Z",
    signLogger,
  );
  assert.equal(loggedSignature.digest, signature.digest);
  const signedLog = signSink.records.find((record) => record.event === "trial.signed");
  assert.ok(signedLog);
  assert.equal(signedLog.operation, "sign");
  assert.equal(signedLog.result, "ok");
  assert.equal(signedLog.campaignId, result.campaignId);
  assert.equal(signedLog.trialId, result.trialId);
  assert.throws(
    () =>
      signTrial(
        result,
        { id: "dm-log", role: "dm" },
        undefined,
        signLogger,
      ),
    SigningError,
  );
  const rejectedSign = signSink.records.find(
    (record) => record.event === "trial.sign_rejected",
  );
  assert.ok(rejectedSign);
  assert.equal(rejectedSign.errorCode, "ONLY_GM_CAN_SIGN");
  assert.equal(rejectedSign.counts?.officialStateChanged, false);
  assert.equal(signature.digest, computeResultDigest(result));
  assert.throws(
    () => signTrial(result, { id: "dm-test", role: "dm" }),
    (error: unknown) => error instanceof SigningError && error.code === "ONLY_GM_CAN_SIGN",
  );
  const diagnosticsChanged: TrialResult = structuredClone(result);
  diagnosticsChanged.trialId = "another-run-id";
  diagnosticsChanged.phases[0]!.durationMs = 99999;
  assert.equal(computeResultDigest(diagnosticsChanged), signature.digest);
  verifySignature(diagnosticsChanged, signature);

  const tampered: TrialResult = structuredClone(result);
  tampered.candidateState.units["blue-11acr"]!.personnel -= 1;
  assert.notEqual(computeResultDigest(tampered), signature.digest);
  assert.throws(
    () => verifySignature(tampered, signature),
    (error: unknown) =>
      error instanceof SigningError && error.code === "SIGNATURE_DIGEST_MISMATCH",
  );

  const saveDir = makeTempDir("sign-tamper");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  const pointerBefore = JSON.stringify(readCurrentPointer(saveDir));
  const sink = new MemorySink();
  const logger = new Logger({ sink, level: "info" });
  assert.throws(
    () =>
      commitTrial({
        saveDir,
        result: tampered,
        signature,
        frozenOrders: built.frozenOrders,
        refereeInput: built.refereeInput,
        logger,
      }),
    (error: unknown) =>
      error instanceof SigningError && error.code === "SIGNATURE_DIGEST_MISMATCH",
  );
  assert.equal(JSON.stringify(readCurrentPointer(saveDir)), pointerBefore);
  assert.equal(loadPublishedChain(saveDir).rounds.length, 0);
  const rejected = sink.records.find((record) => record.event === "commit.rejected");
  assert.ok(rejected);
  assert.equal(rejected.errorCode, "SIGNATURE_DIGEST_MISMATCH");
  assert.equal(rejected.counts?.officialStateChanged, false);
});

