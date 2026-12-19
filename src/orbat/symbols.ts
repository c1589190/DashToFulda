import ms from "milsymbol";
import { echelonCode, echelonInfo } from "../formations/echelon.js";
import type { FormationNode } from "../formations/model.js";
import type { Side } from "../model/types.js";

export interface SymbolPalette {
  frame: string;
  fill: string;
  icon: string;
}

export const SYMBOL_PALETTES: Record<Side | "unknown", SymbolPalette> = {
  blue: { frame: "#21456b", fill: "#e6edf5", icon: "#21456b" },
  red: { frame: "#7b3030", fill: "#f5e7e5", icon: "#7b3030" },
  unknown: { frame: "#4b5563", fill: "#eef0f2", icon: "#4b5563" },
};

const FUNCTION_BY_BRANCH: Record<string, string> = {
  armor: "UCA---",
  lightArmor: "UCATL-",
  infantry: "UCI---",
  lightInfantry: "UCIL--",
  mechanized: "UCII--",
  mechanizedInfantry: "UCII--",
  mech: "UCII--",
  motorized: "UCI---",
  airborne: "UCIA--",
  airAssault: "UCIS--",
  mountain: "UCIO--",
  recon: "UCR---",
  reconnaissance: "UCR---",
  armoredRecon: "UCRV--",
  armoredCavalry: "UCRV--",
  cavalry: "UCRV--",
  artillery: "UCF---",
  fieldArtillery: "UCF---",
  mortar: "UCFM--",
  mlrs: "UCFR--",
  antiTank: "UCAA--",
  airDefense: "UCD---",
  aaa: "UCD---",
  air: "UCV---",
  aviation: "UCV---",
  missile: "UCM---",
  support: "UU----",
  maintenance: "USX---",
  logistics: "USS---",
  transport: "UST---",
  transportation: "UST---",
  medical: "USM---",
  chemical: "UUA---",
  borderGuard: "UCI---",
  naval: "UCV---",
  engineer: "UCE---",
  signal: "UUS---",
  communications: "UUS---",
  supply: "USS---",
  headquarters: "UHQ---",
  hq: "UHQ---",
};

export const SUPPORTED_SYMBOL_BRANCHES = [...new Set(Object.keys(FUNCTION_BY_BRANCH))].sort();

type SymbolNode = Pick<FormationNode, "branch" | "type" | "symbol"> & { name?: string; short_name?: string };

export function symbolBranch(node: SymbolNode): string | null {
  const raw = node.type ?? node.branch ?? node.symbol?.type;
  if (typeof raw !== "string" || raw.trim() === "") {
    return /指挥部|司令部/.test(node.name ?? node.short_name ?? "") ? "headquarters" : null;
  }
  const key = raw.trim();
  if (Object.prototype.hasOwnProperty.call(FUNCTION_BY_BRANCH, key)) return key;
  const lower = key.toLowerCase().replace(/[\s_\-]+/g, "");
  for (const candidate of Object.keys(FUNCTION_BY_BRANCH)) {
    if (candidate.toLowerCase().replace(/[\s_\-]+/g, "") === lower) return candidate;
  }
  return null;
}

function validSidc(sidc: string): boolean {
  return /^[A-Z0-9][A-Z0-9.-]{14}$/.test(sidc);
}

export function buildSidcForNode(node: SymbolNode & Pick<FormationNode, "echelon">): {
  sidc: string | null;
  branch: string | null;
  fallback?: string;
} {
  const customSidc = node.symbol?.sidc?.trim().toUpperCase();
  if (customSidc) {
    if (!validSidc(customSidc)) return { sidc: null, branch: null, fallback: "INVALID_SIDC" };
    const echelon = echelonInfo(node.echelon);
    const sidc = echelon ? `${customSidc.slice(0, 11)}${echelon.code}${customSidc.slice(12)}` : customSidc;
    return { sidc, branch: symbolBranch(node) };
  }
  const branch = symbolBranch(node);
  if (!branch) return { sidc: null, branch: null, fallback: "UNKNOWN_BRANCH" };
  const functionId = FUNCTION_BY_BRANCH[branch]!;
  const echelon = echelonInfo(node.echelon)?.code ?? "-";
  const sidc = `SFGP${functionId}-${echelon}---`;
  return { sidc, branch };
}

export interface RenderedSymbol {
  key: string;
  sidc: string | null;
  branch: string | null;
  viewBox: string;
  inner: string;
  fallback?: string;
}

const SYMBOL_CACHE = new Map<string, RenderedSymbol>();

export function clearSymbolCache(): void {
  SYMBOL_CACHE.clear();
}

function parseSymbolSvg(raw: string): { viewBox: string; inner: string } | null {
  const match = /^<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(raw.trim());
  if (!match) return null;
  const viewBox = /\bviewBox="([^"]+)"/.exec(match[1]!)?.[1];
  if (!viewBox) return null;
  return { viewBox, inner: match[2]! };
}

function fallbackSymbol(side: Side | undefined): RenderedSymbol {
  const palette = SYMBOL_PALETTES[side ?? "unknown"];
  const viewBox = "21 6 158 148";
  const inner =
    `<rect x="25" y="50" width="150" height="100" fill="${palette.fill}" stroke="${palette.frame}" stroke-width="6" stroke-dasharray="10 8"/>` +
    `<text x="100" y="116" text-anchor="middle" font-family="sans-serif" font-size="54" font-weight="700" fill="${palette.frame}">?</text>`;
  return {
    key: `fallback|${side ?? "unknown"}`,
    sidc: null,
    branch: null,
    viewBox,
    inner,
    fallback: "UNKNOWN_BRANCH",
  };
}

export function renderMilitarySymbol(
  node: SymbolNode & Pick<FormationNode, "echelon" | "side">,
  options: { force?: boolean } = {},
): RenderedSymbol {
  const resolved = buildSidcForNode(node);
  const side = node.side ?? "blue";
  if (!resolved.sidc) {
    const fallback = fallbackSymbol(node.side);
    if (resolved.fallback) fallback.fallback = resolved.fallback;
    return fallback;
  }
  const key = `${resolved.sidc}|${side}`;
  if (!options.force) {
    const cached = SYMBOL_CACHE.get(key);
    if (cached) return cached;
  }
  const palette = SYMBOL_PALETTES[side] ?? SYMBOL_PALETTES.unknown;
  try {
    const symbol = new ms.Symbol(resolved.sidc, {
      size: 100,
      padding: 0,
      infoFields: false,
      fillColor: palette.fill,
      monoColor: palette.frame,
      strokeWidth: 4,
    });
    const parsed = parseSymbolSvg(symbol.asSVG());
    if (!parsed) {
      const fallback = fallbackSymbol(node.side);
      fallback.fallback = "SYMBOL_RENDER_FAILED";
      return fallback;
    }
    const rendered: RenderedSymbol = {
      key,
      sidc: resolved.sidc,
      branch: resolved.branch,
      viewBox: parsed.viewBox,
      inner: parsed.inner,
    };
    SYMBOL_CACHE.set(key, rendered);
    return rendered;
  } catch {
    const fallback = fallbackSymbol(node.side);
    fallback.fallback = "SYMBOL_RENDER_FAILED";
    return fallback;
  }
}

export function renderMilitarySymbolSvg(
  node: SymbolNode & Pick<FormationNode, "echelon" | "side">,
  options: { width?: number; height?: number; title?: string } = {},
): string {
  const rendered = renderMilitarySymbol(node);
  const width = options.width ?? 72;
  const height = options.height ?? 64;
  const title = options.title ? `<title>${escapeXmlText(options.title)}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${rendered.viewBox}" preserveAspectRatio="xMidYMid meet">${title}${rendered.inner}</svg>`;
}

export function symbolEchelonMarker(node: Pick<FormationNode, "echelon">): string {
  const info = echelonInfo(node.echelon);
  return info?.symbol ?? "?";
}

export function symbolEchelonLabel(node: Pick<FormationNode, "echelon">): string {
  return echelonInfo(node.echelon)?.label ?? "未知层级";
}

export function symbolEchelonCode(node: Pick<FormationNode, "echelon">): string {
  return echelonCode(node.echelon);
}

export function escapeXmlText(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&apos;";
      default: return character;
    }
  });
}
