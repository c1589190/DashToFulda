import type { SyntheticDivisionBuilder } from "./sample-builder.js";

function platoon(
  b: SyntheticDivisionBuilder,
  parentId: string,
  id: string,
  name: string,
  branch: string,
  personnel: number,
  equipment: Record<string, number>,
  echelon: "platoon" | "section" = "platoon",
): string {
  return b.add(parentId, {
    id,
    name,
    shortName: name,
    echelon,
    branch,
    type: branch,
    personnel,
    equipment,
  });
}

export function buildDivarty(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const divarty = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "brigade",
    branch: "artillery",
    type: "artillery",
    personnel: 18,
    equipment: { "m577-command": 1, humvee: 2 },
  });
  const hqCompany = b.add(divarty, {
    id: `${options.id}-hqco`,
    name: "师炮兵司令部连",
    shortName: "炮兵司令部连",
    echelon: "company",
    branch: "headquarters",
    type: "headquarters",
    personnel: 0,
    equipment: {},
  });
  platoon(b, hqCompany, `${options.id}-hqco-target`, "目标侦察排", "recon", 18, {
    humvee: 4,
    "an-vrc-radio": 2,
  });
  platoon(b, hqCompany, `${options.id}-hqco-signal`, "通信排", "signal", 16, {
    "an-vrc-radio": 6,
    humvee: 2,
  });
  platoon(b, hqCompany, `${options.id}-hqco-supply`, "补给排", "logistics", 24, {
    "m35-truck": 6,
    "ammo-truck": 2,
    "fuel-tanker": 1,
  });
  for (const index of [1, 2, 3]) {
    const bn = b.add(divarty, {
      id: `${options.id}-${index}bn`,
      name: `第${index}野战炮兵营`,
      shortName: `第${index}炮兵营`,
      callsign: `${options.callsign}-${index}`,
      echelon: "battalion",
      branch: "artillery",
      type: "artillery",
      personnel: 24,
      equipment: { "m577-command": 1, humvee: 2 },
    });
    const bnHq = b.add(bn, {
      id: `${bn}-hq`,
      name: "营部连",
      shortName: "营部连",
      echelon: "company",
      branch: "headquarters",
      type: "headquarters",
      personnel: 0,
      equipment: {},
    });
    platoon(b, bnHq, `${bn}-hq-recon`, "目标侦察排", "recon", 18, {
      humvee: 4,
      "an-vrc-radio": 2,
    });
    platoon(b, bnHq, `${bn}-hq-maintenance`, "维修排", "maintenance", 24, {
      "m88-recovery": 1,
      "m35-truck": 4,
    });
    platoon(b, bnHq, `${bn}-hq-supply`, "弹药补给排", "logistics", 24, {
      "m35-truck": 8,
      "ammo-truck": 4,
      "fuel-tanker": 1,
    });
    for (const letter of ["A", "B", "C"]) {
      b.addTemplate("us-artillery-battery", bn, {
        idPrefix: `${bn}-${letter.toLowerCase()}`,
        name: `${letter}炮兵连`,
        callsign: `${options.callsign}-${index}-${letter}`,
      });
    }
  }
  return divarty;
}

export function buildCavalrySquadron(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const squadron = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "battalion",
    branch: "armoredRecon",
    type: "armoredRecon",
    personnel: 24,
    equipment: { "m577-command": 2, "m3-cav": 2, humvee: 2 },
  });
  const hqTroop = b.add(squadron, {
    id: `${options.id}-hqtroop`,
    name: "中队部连",
    shortName: "中队部连",
    echelon: "company",
    branch: "headquarters",
    type: "headquarters",
    personnel: 0,
    equipment: {},
  });
  platoon(b, hqTroop, `${options.id}-hqtroop-support`, "支援排", "logistics", 24, {
    humvee: 4,
    "m35-truck": 4,
  });
  platoon(b, hqTroop, `${options.id}-hqtroop-maintenance`, "维修排", "maintenance", 24, {
    "m88-recovery": 2,
    "m35-truck": 4,
  });
  platoon(b, hqTroop, `${options.id}-hqtroop-supply`, "补给排", "logistics", 24, {
    "m35-truck": 8,
    "fuel-tanker": 2,
    "ammo-truck": 2,
  });
  for (const index of [1, 2, 3]) {
    const troop = b.add(squadron, {
      id: `${options.id}-${index}troop`,
      name: `第${index}装甲骑兵连`,
      shortName: `第${index}骑兵连`,
      callsign: `${options.callsign}-${index}`,
      echelon: "company",
      branch: "armoredRecon",
      type: "armoredRecon",
      personnel: 10,
      equipment: { "m3-cav": 1, "m577-command": 1, humvee: 1 },
    });
    const hqSection = b.add(troop, {
      id: `${troop}-hq`,
      name: "连部",
      shortName: "连部",
      echelon: "section",
      branch: "headquarters",
      type: "headquarters",
      personnel: 8,
      equipment: { "m3-cav": 1, humvee: 1 },
    });
    void hqSection;
    platoon(b, troop, `${troop}-scout1`, "第1侦察排", "recon", 12, {
      "m3-cav": 3,
      humvee: 1,
    });
    platoon(b, troop, `${troop}-scout2`, "第2侦察排", "recon", 12, {
      "m3-cav": 3,
      humvee: 1,
    });
    platoon(b, troop, `${troop}-tank`, "坦克排", "armor", 16, {
      "m1-tank": 4,
    });
  }
  return squadron;
}
