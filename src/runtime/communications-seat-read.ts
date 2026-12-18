import type { SeatId } from "../model/types.js";
import { SEAT_IDS, seatRegion, seatSide } from "../model/types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { RoundWorkFile, SeatLetterRecord } from "./work-types.js";
import type { AuthContext } from "./auth.js";
import type {
  CommunicationInboxInput,
  CommunicationWaitInput,
} from "./communications-seat-shared.js";
import { requireSeat } from "./communications-seat-shared.js";

export function readSeatForQuery(
  auth: AuthContext,
  requested?: SeatId,
  allowStaff = true,
): SeatId {
  if (requested !== undefined) {
    const seat = requireSeat(requested);
    if (!auth.has("context.read", { seat })) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该席位信件", { seat });
    }
    return seat;
  }
  if (auth.dmSeats.size === 1) return [...auth.dmSeats][0]!;
  if (auth.dmSeats.size > 1) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "代管多席时必须明确指定席位");
  }
  if (allowStaff && (auth.host || auth.gm)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "主推或 GM 查询时需指定席位");
  }
  throw new RuntimeError("PERMISSION_DENIED", "当前身份没有可读取的席位信箱");
}

export function viewLetter(letter: SeatLetterRecord) {
  return structuredClone(letter);
}

export function listSeatLetters(
  ctx: RunContext,
  round: RoundWorkFile | null,
  input: CommunicationInboxInput,
  seat: SeatId,
) {
  if (!round) {
    return { seat, received: [], sent: [], pending: 0, nextSequence: 0 };
  }
  const status = input.status ?? "all";
  const limit = Math.max(1, Math.min(200, input.limit ?? 100));
  const received = (round.letters ?? [])
    .filter((item) => item.toSeat === seat)
    .filter((item) => status === "all" || item.status === status)
    .filter((item) => input.afterSequence === undefined || item.sequence > input.afterSequence)
    .slice(-limit)
    .map(viewLetter);
  const sent = input.includeSent === false
    ? []
    : (round.letters ?? [])
        .filter((item) => item.fromSeat === seat)
        .filter((item) => input.afterSequence === undefined || item.sequence > input.afterSequence)
        .slice(-limit)
        .map(viewLetter);
  const all = round.letters ?? [];
  return {
    seat,
    side: seatSide(seat),
    openingHour: round.openingHour,
    received,
    sent,
    pending: all.filter((item) => item.toSeat === seat && item.status === "pending").length,
    unexpectedSideLetters: all.filter(
      (item) =>
        (item.toSeat === seat || item.fromSeat === seat) &&
        seatSide(item.fromSeat) !== seatSide(item.toSeat),
    ).length,
    nextSequence: round.nextSequence,
  };
}

export function communicationContacts(
  ctx: RunContext,
  seat: SeatId,
) {
  const side = seatSide(seat);
  const contacts = SEAT_IDS.filter((candidate) => candidate !== seat && seatSide(candidate) === side)
    .map((candidate) => {
      const active = ctx.auth.activeDmParticipantIds(candidate);
      const appointments = ctx.campaign.appointments.filter(
        (item) =>
          item.role === "dm" &&
          item.seat === candidate &&
          item.status === "active" &&
          ctx.campaign.participants[item.participantId]?.status === "active",
      );
      const relationship =
        seatRegion(seat) === "hq"
          ? "subordinate"
          : seatRegion(candidate) === "hq"
            ? "headquarters"
            : "peer";
      return {
        seat: candidate,
        side,
        relationship,
        activeDmParticipantIds: active,
        participants: appointments.map((item) => ({
          participantId: item.participantId,
          appointmentId: item.appointmentId,
          displayName: ctx.campaign.participants[item.participantId]?.displayName ?? item.participantId,
          kind: ctx.campaign.participants[item.participantId]?.kind,
        })),
        reachable: active.length > 0,
      };
    });
  return {
    seat,
    side,
    sameSideOnly: true,
    enemyIsolated: true,
    contacts,
    counts: { contacts: contacts.length, reachable: contacts.filter((item) => item.reachable).length },
  };
}

export function matchingIncomingLetters(
  round: RoundWorkFile,
  seat: SeatId,
  input: CommunicationWaitInput,
): SeatLetterRecord[] {
  const letters = round.letters ?? [];
  if (input.replyTo) {
    return letters.filter(
      (item) =>
        item.toSeat === seat &&
        item.replyTo === input.replyTo &&
        (input.afterSequence === undefined || item.sequence > input.afterSequence),
    );
  }
  if (input.afterSequence !== undefined) {
    return letters.filter(
      (item) => item.toSeat === seat && item.sequence > input.afterSequence!,
    );
  }
  return letters.filter((item) => item.toSeat === seat && item.status === "pending");
}
