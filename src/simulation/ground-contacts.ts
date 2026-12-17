import { assessGroundContact } from "../intelligence/contact.js";
import type { CampaignState } from "../model/campaign.js";

export interface ContactCandidate {
  red: string;
  blue: string;
  atHour: number;
  distanceKm: number;
  sameCorridor: boolean;
}

/** Only compare positions at a known snapshot. Contact does not grant a sighting. */
export function groundContactCandidates(state: CampaignState, atHour: number, corridors: Record<string, string> = {}) {
  const units = Object.values(state.units).filter((u) => u.personnel > 0);
  const red = units.filter((u) => u.side === "red");
  const blue = units.filter((u) => u.side === "blue");
  const contacts: ContactCandidate[] = [];
  for (const a of red)
    for (const b of blue) {
      const result = assessGroundContact(
        { location: a.location, corridor: corridors[a.id] },
        { location: b.location, corridor: corridors[b.id] },
      );
      if (result.contact)
        contacts.push({
          red: a.id,
          blue: b.id,
          atHour,
          distanceKm: Math.round(result.distanceKm * 1000) / 1000,
          sameCorridor: result.conditions.sameCorridor,
        });
    }
  return contacts;
}
