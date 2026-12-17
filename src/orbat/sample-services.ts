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

function companyHq(
  b: SyntheticDivisionBuilder,
  parentId: string,
  id: string,
  name: string,
  branch: string,
  personnel: number,
  equipment: Record<string, number>,
  echelon: "company" | "section" = "company",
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

export function buildAdaBattalion(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const bn = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "battalion",
    branch: "airDefense",
    type: "airDefense",
    personnel: 20,
    equipment: { "m577-command": 1, humvee: 2 },
  });
  const hq = companyHq(b, bn, `${options.id}-hq`, "营部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-radar`, "雷达排", "airDefense", 16, {
    humvee: 2,
    "m577-command": 1,
    "an-vrc-radio": 2,
  });
  platoon(b, hq, `${options.id}-hq-maintenance`, "维修排", "maintenance", 20, {
    "m88-recovery": 1,
    "m35-truck": 3,
  });
  platoon(b, hq, `${options.id}-hq-supply`, "补给排", "logistics", 20, {
    "m35-truck": 4,
    "ammo-truck": 2,
  });
  for (const letter of ["A", "B", "C"]) {
    const battery = companyHq(b, bn, `${options.id}-${letter.toLowerCase()}`, `${letter}防空连`, "airDefense", 0, {});
    companyHq(b, battery, `${battery}-hq`, "连部", "headquarters", 8, {
      "m577-command": 1,
      humvee: 1,
    }, "section");
    platoon(b, battery, `${battery}-missile`, "防空导弹排", "airDefense", 16, {
      "chaparral-sam": 4,
      "m113-apc": 2,
    });
    platoon(b, battery, `${battery}-gun`, "高炮与便携防空排", "airDefense", 18, {
      "m163-vulcan": 4,
      "redeye-manpads": 6,
      humvee: 2,
    });
  }
  return bn;
}

export function buildEngineerBattalion(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const bn = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "battalion",
    branch: "engineer",
    type: "engineer",
    personnel: 20,
    equipment: { "m577-command": 1, humvee: 2 },
  });
  const hq = companyHq(b, bn, `${options.id}-hq`, "营部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-support`, "工兵支援排", "engineer", 24, {
    "m728-cev": 2,
    "m35-truck": 4,
  });
  platoon(b, hq, `${options.id}-hq-maintenance`, "维修排", "maintenance", 20, {
    "m88-recovery": 1,
    "m35-truck": 2,
  });
  platoon(b, hq, `${options.id}-hq-medical`, "医疗排", "medical", 16, {
    "m113-ambulance": 2,
    humvee: 1,
  });
  platoon(b, hq, `${options.id}-hq-supply`, "补给排", "logistics", 24, {
    "m35-truck": 6,
    "fuel-tanker": 1,
  });
  for (const letter of ["A", "B", "C"]) {
    const company = companyHq(b, bn, `${options.id}-${letter.toLowerCase()}`, `${letter}战斗工兵连`, "engineer", 0, {});
    companyHq(b, company, `${company}-hq`, "连部", "headquarters", 8, {
      "m577-command": 1,
      humvee: 1,
    }, "section");
    for (const index of [1, 2, 3]) {
      platoon(b, company, `${company}-p${index}`, `第${index}工兵排`, "engineer", 24, {
        "m728-cev": 2,
        "m35-truck": 2,
        "avlb-bridge": 1,
      });
    }
  }
  const bridge = companyHq(b, bn, `${options.id}-bridge`, "架桥连", "engineer", 0, {});
  companyHq(b, bridge, `${bridge}-hq`, "连部", "headquarters", 8, {
    "m577-command": 1,
    humvee: 1,
  }, "section");
  for (const index of [1, 2]) {
    platoon(b, bridge, `${bridge}-p${index}`, `第${index}架桥排`, "engineer", 20, {
      "avlb-bridge": 4,
      "m728-cev": 1,
      "m35-truck": 2,
    });
  }
  return bn;
}

export function buildSignalBattalion(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const bn = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "battalion",
    branch: "signal",
    type: "signal",
    personnel: 18,
    equipment: { "m577-command": 2, humvee: 2 },
  });
  const hq = companyHq(b, bn, `${options.id}-hq`, "营部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-support`, "通信支援排", "signal", 20, {
    "an-vrc-radio": 8,
    humvee: 2,
  });
  platoon(b, hq, `${options.id}-hq-maintenance`, "维修排", "maintenance", 20, {
    "an-vrc-radio": 4,
    "m35-truck": 3,
    humvee: 2,
  });
  platoon(b, hq, `${options.id}-hq-supply`, "补给排", "logistics", 20, {
    "m35-truck": 4,
    "fuel-tanker": 1,
  });
  for (const letter of ["A", "B", "C"]) {
    const company = companyHq(b, bn, `${options.id}-${letter.toLowerCase()}`, `${letter}通信连`, "signal", 0, {});
    companyHq(b, company, `${company}-hq`, "连部", "headquarters", 8, {
      "m577-command": 1,
      "an-vrc-radio": 2,
      humvee: 1,
    }, "section");
    for (const index of [1, 2]) {
      platoon(b, company, `${company}-p${index}`, `第${index}通信排`, "signal", 20, {
        "an-vrc-radio": 8,
        humvee: 2,
        "m35-truck": 1,
      });
    }
  }
  return bn;
}
