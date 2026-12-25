export type Side = "red" | "blue";
export type Region = "fulda" | "northag" | "south" | "hq";
export type SeatId = `${Side}:${Region}`;

export const SIDES: readonly Side[] = ["red", "blue"];
export const REGIONS: readonly Region[] = ["fulda", "northag", "south", "hq"];
export const SEAT_IDS: readonly SeatId[] = [
  "red:fulda",
  "red:northag",
  "red:south",
  "red:hq",
  "blue:fulda",
  "blue:northag",
  "blue:south",
  "blue:hq",
];

type SeatTree = { nodes: readonly { id: string }[]; metadata?: Record<string, unknown> };
const legacySeats = SEAT_IDS.filter(seat => seatRegion(seat) !== 'south');
export function activeSeats(tree?: SeatTree): readonly SeatId[] {
  const seats = tree?.metadata?.activeSeats;
  if (seats !== undefined) {
    if (!Array.isArray(seats) || !seats.length || !seats.every(isSeatId) || new Set(seats).size !== seats.length) throw Error('INVALID_SEAT_ROSTER');
    return seats;
  }
  return tree?.nodes.some(node => node.id === 'blue-south-hq') ? SEAT_IDS : legacySeats;
}

export function activeTheaters(tree?: SeatTree) {
  return activeSeats(tree).includes('blue:south')
    ? ['fulda', 'northag', 'south'] as const : ['fulda', 'northag'] as const;
}

export function isSeatId(value: string): value is SeatId {
  return (SEAT_IDS as readonly string[]).includes(value);
}

export function seatSide(seat: SeatId): Side {
  return seat.startsWith("red:") ? "red" : "blue";
}

export function seatRegion(seat: SeatId): Region {
  return seat.split(":")[1] as Region;
}

export interface GeoPoint {
  lon: number;
  lat: number;
}

export function isSide(value: string): value is Side {
  return value === "red" || value === "blue";
}
