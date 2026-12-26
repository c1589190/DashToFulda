import { ReadinessError } from "../readiness/model.js";
import type { R2IsolatedEncounter, R2EncounterParty } from "./r2-isolated-round.js";

export type FrontSide = "a" | "b";
export type FrontParty = R2EncounterParty & { arrivedSecond: number; readySecond: number; untilSecond: number; priority: number; observedSecond: number; basisRef: string };
type PendingFront = { front: R2IsolatedEncounter; parties: Record<FrontSide, FrontParty[]> };

/** 前线只预约各部署的实际占位；每场结束时才按全局时序送去核账。 */
export function openR2Fronts() {
  const open = new Map<string, PendingFront>();
  const occupied = new Map<string, { id: string; side: FrontSide }>();
  const held = (deploymentId: string) => occupied.get(deploymentId);
  function attach(id: string, side: FrontSide, party: FrontParty) {
    const row = open.get(id);
    if (!row || held(party.deploymentId)) throw new ReadinessError("NEEDS_RULING", "R2_FRONTAGE_BOOKING_CONFLICT");
    // 已就绪的增援也要等待主战场展开，不能把投入倒填到交火窗口之前。
    if (party.readySecond < row.front.contact.fromSecond) party = { ...party, readySecond:row.front.contact.fromSecond };
    if (party.readySecond >= Math.min(party.untilSecond, row.front.contact.toSecond)) return false;
    row.parties[side].push(party);
    occupied.set(party.deploymentId, { id, side });
    return true;
  }
  function start(front: R2IsolatedEncounter, a: FrontParty, b: FrontParty) {
    open.set(front.id, { front, parties: { a: [], b: [] } });
    if (!attach(front.id, "a", a) || !attach(front.id, "b", b)) {
      throw new ReadinessError("NEEDS_RULING", "R2_FRONTAGE_BOOKING_CONFLICT");
    }
  }
  function nextBoundary(second: number) {
    let boundary = Infinity;
    for (const { front, parties } of open.values()) {
      const end = front.contact.toSecond;
      boundary = Math.min(boundary, end);
      for (const row of [...parties.a, ...parties.b]) {
        if (row.untilSecond > second) boundary = Math.min(boundary, row.untilSecond);
        if (row.readySecond > second) boundary = Math.min(boundary, row.readySecond);
      }
    }
    return boundary;
  }
  function closeAt(second: number) {
    const due = [...open.values()].filter(({ front, parties }) => front.contact.toSecond <= second ||
      (["a", "b"] as const).some(side => !parties[side].some(row => row.readySecond <= second && second < row.untilSecond)))
      .filter(row => second > row.front.contact.fromSecond).sort((x, y) => x.front.contact.toSecond - y.front.contact.toSecond || x.front.id.localeCompare(y.front.id));
    const row = due[0];
    if (!row) return;
    const { front, parties } = row;
    const toSecond = Math.min(second, front.contact.toSecond);
    const participants = (["a", "b"] as const).flatMap(side => parties[side].map(party => ({ ...party, side,
      fromSecond: party.readySecond, toSecond: Math.min(toSecond, party.untilSecond) })));
    return { ...front, contact: { ...front.contact, toSecond }, participants };
  }
  function finish(id: string) {
    const row = open.get(id)!;
    for (const party of [...row.parties.a, ...row.parties.b]) occupied.delete(party.deploymentId);
    open.delete(id);
  }
  return { start, attach, held, nextBoundary, closeAt, finish, get: (id: string) => open.get(id)?.front };
}
