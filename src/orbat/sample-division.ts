import type { CampaignState } from "../model/campaign.js";
import type { EquipmentCatalog } from "../formations/equipment.js";
import type { FormationDocument } from "../formations/model.js";
import type { TemplateLibrary } from "../formations/templates.js";
import type { DeploymentDocument } from "../deployment/types.js";
import { syncUnitProjection } from "../deployment/projection.js";
import {
  loadSampleResources,
  SAMPLE_SOURCE_NOTE,
  SyntheticDivisionBuilder,
  type SampleResources,
} from "./sample-builder.js";
import { buildBrigade, buildMechBattalion, buildTankBattalion } from "./sample-maneuver.js";
import { buildCavalrySquadron, buildDivarty } from "./sample-artillery.js";
import { buildAdaBattalion, buildEngineerBattalion, buildSignalBattalion } from "./sample-services.js";
import { buildDiscom } from "./sample-discom.js";

export const SAMPLE_DIVISION_ROOT_ID = "us-3ad";
export const SAMPLE_DIVISION_NOTICE =
  "合成验收样例：按 1980 年代美军装甲师组织风格构造的美军第3装甲师风格编制，细化到排；全部数值为合成估算，不代表真实第 3 装甲师战斗序列或历史实数。";

function addDivisionHqCompany(b: SyntheticDivisionBuilder, rootId: string): void {
  const hqCo = b.add(rootId, {
    id: "us-3ad-hqco",
    name: "师部连",
    shortName: "师部连",
    echelon: "company",
    branch: "headquarters",
    type: "headquarters",
    personnel: 0,
    equipment: {},
  });
  const platoons: Array<[string, string, string, number, Record<string, number>]> = [
    ["us-3ad-hqco-command", "指挥所排", "headquarters", 24, { "m577-command": 2, humvee: 4, "an-vrc-radio": 4 }],
    ["us-3ad-hqco-security", "警卫排", "infantry", 18, { humvee: 4 }],
    ["us-3ad-hqco-signal", "通信排", "signal", 18, { "an-vrc-radio": 6, humvee: 2 }],
    ["us-3ad-hqco-service", "勤务排", "logistics", 20, { "m35-truck": 4, "fuel-tanker": 1 }],
  ];
  for (const [id, name, branch, personnel, equipment] of platoons) {
    b.add(hqCo, {
      id,
      name,
      shortName: name,
      echelon: "platoon",
      branch,
      type: branch,
      personnel,
      equipment,
    });
  }
}

export function buildSyntheticUsArmoredDivision(
  resources: Partial<SampleResources> & { assetsDir?: string } = {},
): { document: FormationDocument; catalog: EquipmentCatalog; templates: TemplateLibrary } {
  const loaded = loadSampleResources(resources.assetsDir);
  const catalog = resources.catalog ?? loaded.catalog;
  const templates = resources.templates ?? loaded.templates;
  const b = new SyntheticDivisionBuilder({ catalog, templates });
  const rootId = SAMPLE_DIVISION_ROOT_ID;
  b.add(null, {
    id: rootId,
    name: "第3装甲师（合成验收样例）",
    shortName: "第3装甲师",
    callsign: "3 AD",
    echelon: "division",
    branch: "armor",
    type: "armor",
    personnel: 24,
    equipment: { "m577-command": 2, "m35-truck": 2, humvee: 4, "an-vrc-radio": 4 },
    metadata: { synthetic: true, notice: SAMPLE_DIVISION_NOTICE },
  });
  addDivisionHqCompany(b, rootId);
  buildBrigade(b, rootId, { id: "us-3ad-1bde", name: "第1旅", callsign: "1 BDE", index: 1 });
  buildBrigade(b, rootId, { id: "us-3ad-2bde", name: "第2旅", callsign: "2 BDE", index: 2 });
  buildBrigade(b, rootId, { id: "us-3ad-3bde", name: "第3旅", callsign: "3 BDE", index: 3 });
  buildDivarty(b, rootId, { id: "us-3ad-divarty", name: "师炮兵", callsign: "DIVARTY" });
  buildCavalrySquadron(b, rootId, { id: "us-3ad-cav", name: "第3装甲骑兵中队", callsign: "3 CAV" });
  buildAdaBattalion(b, rootId, { id: "us-3ad-ada", name: "第3防空营", callsign: "3 ADA" });
  buildEngineerBattalion(b, rootId, { id: "us-3ad-eng", name: "第3工兵营", callsign: "3 ENG" });
  buildSignalBattalion(b, rootId, { id: "us-3ad-sig", name: "第3通信营", callsign: "3 SIG" });
  buildDiscom(b, rootId, { id: "us-3ad-discom", name: "第3支援司令部", callsign: "DISCOM" });
  const document = b.finish({
    rootId,
    documentId: "us-3ad-synthetic-1980",
    title: "美军第3装甲师风格合成编制（细化到排）",
    notice: SAMPLE_DIVISION_NOTICE,
  });
  return { document, catalog, templates };
}

export function buildConcentratedDeployment(document: FormationDocument): DeploymentDocument {
  const root = document.nodes.find((node) => node.id === document.root_id);
  return {
    schemaVersion: 1,
    entities: [
      {
        id: "blue-3ad-main",
        name: "第3装甲师主力",
        side: "blue",
        kind: "headquarters",
        formationNodeId: document.root_id,
        location: { lon: 9.52, lat: 50.43 },
        hq: {
          echelon: "division",
          type: "headquarters",
          seatId: "blue:fulda",
          note: "整师集中部署（合成验收样例）",
        },
        source: "explicit",
        metadata: { synthetic: true, note: root?.name ?? "整师集中部署" },
      },
    ],
    metadata: { synthetic: true, note: "集中部署示例" },
  };
}

export function buildSampleDeployments(document: FormationDocument): DeploymentDocument {
  return {
    schemaVersion: 1,
    entities: [
      {
        id: "blue-3ad-main",
        name: "第3装甲师主力",
        side: "blue",
        kind: "headquarters",
        formationNodeId: document.root_id,
        location: { lon: 9.52, lat: 50.43 },
        hq: {
          echelon: "division",
          type: "headquarters",
          seatId: "blue:fulda",
          note: "师主力集中部署；排除独立部署的第2旅与第3旅第1坦克营",
        },
        source: "explicit",
      },
      {
        id: "blue-3ad-2bde",
        name: "第2旅",
        side: "blue",
        kind: "detachment",
        formationNodeId: "us-3ad-2bde",
        location: { lon: 9.7, lat: 50.55 },
        source: "explicit",
      },
      {
        id: "blue-3ad-3bde-1bn",
        name: "第3旅第1坦克营",
        side: "blue",
        kind: "detachment",
        formationNodeId: "us-3ad-3bde-1bn",
        location: { lon: 9.85, lat: 50.61 },
        source: "explicit",
      },
    ],
    metadata: {
      synthetic: true,
      note: "演示整师集中部署、旅独立部署与营独立部署及嵌套去重。",
    },
  };
}

export function buildSampleState(options: {
  document?: FormationDocument;
  deployments?: DeploymentDocument;
  catalog?: EquipmentCatalog;
} = {}): CampaignState {
  const built = buildSyntheticUsArmoredDivision();
  const document = options.document ?? built.document;
  const deployments = options.deployments ?? buildSampleDeployments(document);
  const base: CampaignState = {
    campaignId: "us-3ad-synthetic-1980",
    hour: 0,
    dataVersion: 2,
    formations: document,
    commandAssignments: { [document.root_id]: "blue:fulda" },
    deployments,
    units: {},
    airbases: {
      "blue-fulda-ab": {
        id: "blue-fulda-ab",
        name: "蓝方富尔达机场（合成）",
        side: "blue",
        location: { lon: 9.68, lat: 50.56 },
        status: "normal",
        repairHoursRemaining: 0,
      },
      "red-werra-ab": {
        id: "red-werra-ab",
        name: "红方韦拉机场（合成）",
        side: "red",
        location: { lon: 9.93, lat: 50.45 },
        status: "normal",
        repairHoursRemaining: 0,
      },
    },
  };
  return syncUnitProjection(base);
}

export { SAMPLE_SOURCE_NOTE };
