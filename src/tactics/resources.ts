import { existsSync } from "node:fs";
import { z } from "zod";
import { seatSide, SEAT_IDS, type SeatId } from "../model/types.js";
import { digestOf } from "../storage/digest.js";
import { readJsonFile, writeJsonAtomic } from "../storage/io.js";
import { safeResourcePath } from "../storage/resources.js";
import { ReadinessError } from "../readiness/model.js";
import type { TacticRules } from "./rules.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const tacticContentRef = z.object({ digest: hash, path: z.string(), compiledDigest: hash }).strict();
export type TacticContentRef = z.infer<typeof tacticContentRef>;
const documentSchema = z.object({ campaignId: z.string().min(1), ownerSeat: z.enum(SEAT_IDS),
  sharedWith: z.array(z.enum(SEAT_IDS)), rulesDigest: hash, source: z.unknown() }).strict();
type TacticDocument = z.infer<typeof documentSchema>;
const template = (digest: string) => `resources/tactics/${digest}.json`;

export function writeTacticResource(saveDir: string, input: { campaignId: string; ownerSeat: SeatId; sharedWith?: SeatId[];
  source: unknown; rules: TacticRules }): TacticContentRef {
  const compiled = input.rules.compile(input.source);
  const document = documentSchema.parse({ campaignId: input.campaignId, ownerSeat: input.ownerSeat,
    sharedWith: [...new Set(input.sharedWith ?? [])].filter(seat => seat !== input.ownerSeat).sort(),
    source: structuredClone(input.source), rulesDigest: input.rules.compiler.digest });
  if (document.sharedWith.some(seat => seatSide(seat) !== seatSide(document.ownerSeat))) {
    throw new ReadinessError("NEEDS_RULING", "私有卡不能分享给对方席位");
  }
  const digest = digestOf(document);
  const path = template(digest);
  const file = safeResourcePath(saveDir, path);
  const ref = { digest, path, compiledDigest: compiled.digest };
  if (!existsSync(file)) writeJsonAtomic(file, { schemaVersion: 1, digest, document });
  readTacticResource(saveDir, ref, input.rules, { campaignId: document.campaignId, seat: document.ownerSeat });
  return ref;
}

/** 席位选择或核对本席可用版本；已冻结重推由受信服务按冻结来源读取。 */
export function readAuthorizedTactic(saveDir: string, reference: TacticContentRef, rules: TacticRules,
  access: { campaignId: string; seat: SeatId }) {
  let document: TacticDocument;
  try {
    const ref = tacticContentRef.parse(reference);
    if (ref.path !== template(ref.digest)) throw new Error();
    const file = readJsonFile<{ schemaVersion: number; digest: string; document: unknown }>(safeResourcePath(saveDir, ref.path));
    if (file.schemaVersion !== 1 || file.digest !== ref.digest || digestOf(file.document) !== ref.digest) throw new Error();
    document = documentSchema.parse(file.document);
  } catch {
    throw new ReadinessError("NEEDS_RULING", "私有战术资源不可用或摘要不一致");
  }
  if (document.campaignId !== access.campaignId || document.rulesDigest !== rules.compiler.digest ||
      seatSide(document.ownerSeat) !== seatSide(access.seat) ||
      (document.ownerSeat !== access.seat && !document.sharedWith.includes(access.seat))) {
    throw new ReadinessError("NEEDS_RULING", "私有战术资源不可用或摘要不一致");
  }
  const compiled = rules.compile(document.source);
  if (compiled.digest !== reference.compiledDigest) throw new ReadinessError("NEEDS_RULING", "私有战术资源不可用或摘要不一致");
  return { compiled, source: structuredClone(document.source) };
}

export function readTacticResource(saveDir: string, reference: TacticContentRef, rules: TacticRules,
  access: { campaignId: string; seat: SeatId }) {
  return readAuthorizedTactic(saveDir, reference, rules, access).compiled;
}
