import { existsSync } from "node:fs";
import {
  combatComponentSchema, combatManifestRef, combatManifestSchema, combatResourcePath, combatRuleRefSchema,
  makeCombatManifest, type CombatComponent, type CombatManifest, type CombatRuleRef, type CombatSelection,
} from "../model/combat-rules.js";
import { digestOf } from "./digest.js";
import { readJsonFile, writeJsonAtomic } from "./io.js";
import { safeResourcePath } from "./resources.js";

type Kind = "combat-rules" | "combat-components";
export class CombatResourceError extends Error {
  constructor(readonly code: "RULE_RESOURCE_MISSING" | "RULES_DIGEST_MISMATCH", readonly kind: Kind) {
    super(code === "RULE_RESOURCE_MISSING" ? `缺少规则依赖：${kind}` : `规则依赖校验失败：${kind}`);
  }
}

export function isCombatResourcePath(path: string): boolean {
  return /^resources\/(?:combat-rules|combat-components)\/[a-f0-9]{64}\.json$/.test(path);
}

export function readCombatResource(saveDir: string, path: string): CombatManifest | CombatComponent {
  const kind = path.startsWith("resources/combat-rules/") ? "combat-rules" : "combat-components";
  try {
    if (!isCombatResourcePath(path)) throw new Error();
    const absolute = safeResourcePath(saveDir, path);
    if (!existsSync(absolute)) throw new CombatResourceError("RULE_RESOURCE_MISSING", kind);
    const raw = readJsonFile<Record<string, unknown>>(absolute);
    const content = (kind === "combat-rules" ? combatManifestSchema : combatComponentSchema).parse(raw.content);
    if (raw.schemaVersion !== 1 || raw.kind !== kind || raw.digest !== digestOf(raw.content) ||
        combatResourcePath(kind, String(raw.digest)) !== path || digestOf(content) !== raw.digest) throw new Error();
    return content;
  } catch (error) {
    if (error instanceof CombatResourceError) throw error;
    throw new CombatResourceError("RULES_DIGEST_MISMATCH", kind);
  }
}

export function loadCombatManifest(saveDir: string, input: CombatRuleRef): CombatManifest {
  const ref = combatRuleRefSchema.safeParse(input);
  if (!ref.success || ref.data.path !== combatResourcePath("combat-rules", ref.data.digest)) {
    throw new CombatResourceError("RULES_DIGEST_MISMATCH", "combat-rules");
  }
  const manifest = readCombatResource(saveDir, ref.data.path) as CombatManifest;
  if (manifest.version !== ref.data.version) throw new CombatResourceError("RULES_DIGEST_MISMATCH", "combat-rules");
  const components = manifest.components.map(entry => {
    if (entry.path !== combatResourcePath("combat-components", entry.digest)) {
      throw new CombatResourceError("RULES_DIGEST_MISMATCH", "combat-components");
    }
    const component = readCombatResource(saveDir, entry.path) as CombatComponent;
    if (entry.kind !== component.kind || entry.version !== component.version || entry.visibility !== component.visibility) {
      throw new CombatResourceError("RULES_DIGEST_MISMATCH", "combat-components");
    }
    return component;
  });
  try {
    const normalized = makeCombatManifest({ ...manifest, components });
    if (digestOf(normalized) !== ref.data.digest) throw new Error();
  } catch {
    throw new CombatResourceError("RULES_DIGEST_MISMATCH", "combat-rules");
  }
  return manifest;
}

export function writeCombatManifest(saveDir: string, selection: CombatSelection): CombatRuleRef {
  const manifest = makeCombatManifest(selection);
  const ref = combatManifestRef(manifest);
  function store(kind: Kind, digest: string, content: CombatManifest | CombatComponent) {
    const relative = combatResourcePath(kind, digest);
    const path = safeResourcePath(saveDir, relative);
    if (existsSync(path)) readCombatResource(saveDir, relative);
    else writeJsonAtomic(path, { schemaVersion: 1, kind, digest, content });
  }
  for (const component of selection.components) store("combat-components", digestOf(component), component);
  store("combat-rules", ref.digest, manifest);
  loadCombatManifest(saveDir, ref);
  return ref;
}
