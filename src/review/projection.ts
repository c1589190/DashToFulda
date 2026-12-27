import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  publicTerrainMetadata,
  type PublicTerrainMetadata,
  type TerrainMetadata,
} from "../terrain/index.js";
import { buildTimeline, type TimelineNode } from "./timeline.js";

export const DEFAULT_SYNTHETIC_NOTICE =
  "合成裁判数据：仅用于验证流程与状态一致性，不代表真实战斗规则、历史兵力或真实地形裁决。地形样例为现代公开高程，非 1980 年历史重建。";

export interface ViewerProjection {
  campaignId: string;
  synthetic: boolean;
  notice: string;
  currentHour: number;
  currentLabel: string;
  defaultSelectedHour: number;
  labels: {
    terrain: string;
    adjudication: string;
    view: string;
  };
  nodes: TimelineNode[];
  terrain: PublicTerrainMetadata;
}

export interface BuildProjectionOptions {
  saveDir: string;
  refereeReview?: boolean;
  privateOrders?: boolean;
  branchId?: string;
  terrainDir?: string;
  scenarioDir?: string;
  notice?: string;
}

function readScenario(scenarioDir: string | undefined, campaignId: string) {
  if (!scenarioDir) return undefined;
  const metaPath = resolve(scenarioDir, "scenario.json");
  if (!existsSync(metaPath)) return undefined;
  try {
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as {
      campaignId?: string;
      notice?: string;
      synthetic?: boolean;
      files?: { combatRadii?: string };
    };
    return meta.campaignId === campaignId ? meta : undefined;
  } catch {
    return undefined;
  }
}

export function buildViewerProjection(
  options: BuildProjectionOptions,
): ViewerProjection {
  const terrainDir =
    options.terrainDir ?? resolve(process.cwd(), "assets", "terrain");
  const metadata = JSON.parse(
    readFileSync(resolve(terrainDir, "metadata.json"), "utf8"),
  ) as TerrainMetadata;
  const timeline = buildTimeline(options.saveDir, options.refereeReview, options.branchId, options.privateOrders);
  const scenario = readScenario(options.scenarioDir, timeline.campaignId);
  const notice = options.notice ?? scenario?.notice ?? DEFAULT_SYNTHETIC_NOTICE;
  // Display metadata can be revised without rewriting signed campaign history.
  if (scenario?.files?.combatRadii && options.scenarioDir) {
    const file = resolve(options.scenarioDir, scenario.files.combatRadii);
    const radii: Record<string, { combatRadiusKm: number | null; status: string }> = JSON.parse(readFileSync(file, 'utf8'));
    for (const { state } of timeline.nodes) {
      for (const unit of state.units) {
        const entry = radii[unit.formation.nodeId];
        if (!entry || !['estimated', 'documented'].includes(entry.status)) continue;
        const km = entry.combatRadiusKm;
        if (km !== null && Number.isFinite(km) && km > 0 && unit.combatRadiusKm === undefined) {
          unit.combatRadiusKm = km;
          unit.radiusEstimated = entry.status === 'estimated';
        }
      }
    }
  }
  return {
    campaignId: timeline.campaignId,
    synthetic: scenario?.synthetic ?? true,
    notice,
    currentHour: timeline.currentHour,
    currentLabel: timeline.currentLabel,
    defaultSelectedHour: timeline.currentHour,
    labels: {
      terrain: "真实地形样例（现代公开高程，非 1980 年重建）",
      adjudication: "合成裁判数据（固定输入，不代表战斗规则）",
      view: "裁判全图视角（只读复盘，不含私令/日志/候选）",
    },
    nodes: timeline.nodes,
    terrain: publicTerrainMetadata(metadata),
  };
}
