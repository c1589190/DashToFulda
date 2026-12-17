import type { CampaignState } from "../src/model/campaign.js";
import type { FormationNode } from "../src/formations/model.js";
import { deployFormationNode } from "../src/deployment/state-ops.js";

const q = (value: number) => ({ status: "known" as const, value });

function n(
  id: string,
  parent_id: string | null,
  name: string,
  echelon: FormationNode["echelon"],
  branch: string,
  personnel: number,
  equipment: Record<string, number>,
): FormationNode {
  return {
    id,
    parent_id,
    name,
    short_name: name,
    side: "blue",
    system: "us-army",
    country: "USA",
    echelon,
    branch,
    type: branch,
    direct: {
      personnel: q(personnel),
      equipment: Object.fromEntries(Object.entries(equipment).map(([key, value]) => [key, q(value)])),
    },
  };
}

export function smallFormationTree() {
  return {
    schemaVersion: 2,
    documentId: "deployment-fixture",
    root_id: "div",
    nodes: [
      n("div", null, "第1师", "division", "headquarters", 10, { "m577-command": 1 }),
      n("bde1", "div", "第1旅", "brigade", "armor", 5, { "m1-tank": 1 }),
      n("bn1", "bde1", "第1坦克营", "battalion", "armor", 5, { "m1-tank": 2 }),
      n("co1", "bn1", "第1坦克连", "company", "armor", 10, { "m1-tank": 4 }),
      n("co2", "bn1", "第2机步连", "company", "mechanizedInfantry", 10, { "m2-ifv": 4 }),
      n("bn2", "bde1", "第2坦克营", "battalion", "armor", 5, { "m1-tank": 2 }),
      n("bde2", "div", "第2旅", "brigade", "mechanizedInfantry", 5, { "m2-ifv": 1 }),
      n("bn3", "bde2", "第3机步营", "battalion", "mechanizedInfantry", 5, { "m2-ifv": 2 }),
      n("co3", "bn3", "第3机步连", "company", "mechanizedInfantry", 10, { "m2-ifv": 4 }),
    ],
  };
}

export function smallCampaignState(): CampaignState {
  const base: CampaignState = {
    campaignId: "deployment-test",
    hour: 0,
    dataVersion: 2,
    formations: smallFormationTree(),
    commandAssignments: { div: "blue:fulda" },
    units: {},
    airbases: {
      "blue-fulda-ab": {
        id: "blue-fulda-ab",
        name: "合成机场",
        side: "blue",
        location: { lon: 9.68, lat: 50.56 },
        status: "normal",
        repairHoursRemaining: 0,
      },
    },
  };
  return deployFormationNode(base, {
    id: "div-main",
    nodeId: "div",
    name: "第1师主力",
    location: { lon: 9.5, lat: 50.5 },
    kind: "headquarters",
    hq: { echelon: "division", type: "headquarters", seatId: "blue:fulda" },
  });
}
