import { loadPublishedChain } from "../storage/campaign-store.js";
import { loadPublishedRecon } from "../storage/recon-store.js";
import { digestOf } from "../storage/digest.js";
import { activeSeats, isSeatId, seatSide, type SeatId } from "../model/types.js";
import type { CampaignState } from "../model/campaign.js";
import { queryIntelligence, type PublicIntelUnit } from "../intelligence/index.js";
import { projectReconReceipts, type ReconPublication } from "../reconnaissance/index.js";

interface Frame {
  key: string;
  hour: number;
  state: CampaignState;
  recon?: ReconPublication;
  candidates?: import("../simulation/ground-contacts.js").ContactCandidate[];
}

function publishedFrames(saveDir: string) {
  const { openingState, rounds, pointer } = loadPublishedChain(saveDir);
  const frames: Frame[] = [];
  let current = openingState;
  function snapshot(candidates?: Frame["candidates"]) {
    frames.push({ key: String(current.hour), hour: current.hour, state: current, candidates });
  }
  function checkpoint(publication?: ReconPublication) {
    if (!publication) return;
    const { result } = publication;
    if (
      result.openingDigest !== digestOf(current) ||
      result.campaignId !== current.campaignId ||
      result.openingHour !== current.hour
    ) {
      throw new Error("侦察节点与期初不一致");
    }
    frames.push({
      key: `${current.hour}-recon`,
      hour: result.decisionEffectiveHour,
      state: result.stateAfter,
      recon: publication,
    });
  }
  snapshot();
  for (const { history } of rounds) {
    checkpoint(history.reconPublication);
    current = history.stateAfter;
    snapshot(history.phases.find((p) => p.phase === "3B")?.outcome.contactCandidates);
  }
  checkpoint(loadPublishedRecon(saveDir, pointer.hour)?.publication);
  return frames;
}

// 阵营综合按席位已收内容取并集。保持单份估计完整，不拼接多席的推断。
export function intelligenceFrame(saveDir: string, key: string, view: string) {
  return intelligenceReader(saveDir)(key, view);
}

export function intelligenceReader(saveDir: string) {
  const frames = publishedFrames(saveDir);
  return (key: string, view: string) => projectFrame(frames, key, view);
}

function projectFrame(frames: Frame[], key: string, view: string) {
  const gm = view === "gm";
  if (!gm && view !== "red" && view !== "blue" && !isSeatId(view)) return null;
  const frame = frames.find((f) => f.key === key);
  if (!frame) return null;
  const { state, hour, recon } = frame;
  const seats = activeSeats(state.formations).filter((s) => gm || view === s || seatSide(s) === view);
  if (!seats.length) return null;
  const contacts = new Map<string, PublicIntelUnit & { seats: SeatId[] }>();
  const reports = new Map<
    string,
    { id: string; side: string; source: string; hour: number; description?: string; unit?: string; seats: SeatId[] }
  >();
  for (const seat of seats) {
    const intel = queryIntelligence(state, { side: seatSide(seat), seat, atHour: hour });
    for (const unit of intel.units) {
      const id = `${unit.side}:${unit.id}`;
      const previous = contacts.get(id);
      const latest = previous && previous.lastObservedHour > unit.lastObservedHour ? previous : unit;
      contacts.set(id, { ...latest, seats: [...(previous?.seats ?? []), seat] });
    }
    for (const r of intel.reports) {
      const k = `${r.side}:${r.id}`;
      reports.set(k, {
        id: r.id,
        side: r.side,
        unit: r.intelUnitId,
        source: r.source.type,
        hour: r.observedAtHour,
        description: r.description,
        seats: [...(reports.get(k)?.seats ?? []), seat],
      });
    }
  }
  const units = Object.values(state.units)
    .filter((u) => gm || seats.some((s) => seatSide(s) === u.side))
    .map(({ id, name, location, side, symbol }) => ({ id, name, location, side, symbol }));
  const tasks = recon ? seats.flatMap((seat) => projectReconReceipts(recon.result, seat, hour)) : [];
  return {
    campaignId: state.campaignId,
    key,
    hour,
    view,
    ...(gm ? { revision: recon?.signature.digest ?? digestOf(state) } : {}),
    frames: frames.map((f) => ({ key: f.key, hour: f.hour, recon: !!f.recon })),
    units,
    contacts: [...contacts.values()],
    reports: [...reports.values()],
    tasks,
    ...(gm
      ? {
          candidates: frame.candidates ?? [],
          links: (state.intelligence?.links ?? [])
            .filter(
              (link) => link.reportIds.length === 0 || link.reportIds.some((id) => reports.has(`${link.side}:${id}`)),
            )
            .map(({ side, intelUnitId, targetUnitIds, kind }) => ({ side, intelUnitId, targetUnitIds, kind })),
        }
      : {}),
  };
}
