export type Side = "red" | "blue";
export type Region = "fulda" | "northag" | "hq";
export type SeatId = `${Side}:${Region}`;

export const SIDES: readonly Side[] = ["red", "blue"];
export const REGIONS: readonly Region[] = ["fulda", "northag", "hq"];
export const SEAT_IDS: readonly SeatId[] = [
  "red:fulda",
  "red:northag",
  "red:hq",
  "blue:fulda",
  "blue:northag",
  "blue:hq",
];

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
