import type { ServiceDeps } from "./core.js";
import type { CommandPreviewGroupResult, CommandPreviewResult } from "./command-intent-types.js";

/** 进程内有界预演缓存；不写正式存档，重启后按相同键重算。 */
export class CommandPreviewCache {
  private readonly entries = new Map<string, CommandPreviewResult>();

  constructor(private readonly maxEntries = 64) {}

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  get(key: string): CommandPreviewResult | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    this.entries.delete(key);
    this.entries.set(key, existing);
    return structuredClone(existing);
  }

  set(key: string, value: CommandPreviewResult): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, structuredClone(value));
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

const caches = new WeakMap<ServiceDeps, CommandPreviewCache>();

export function previewCacheFor(deps: ServiceDeps): CommandPreviewCache {
  let cache = caches.get(deps);
  if (!cache) {
    cache = new CommandPreviewCache();
    caches.set(deps, cache);
  }
  return cache;
}


/** 与单条预演分开的有界联合预演缓存；同样只驻留进程内。 */
export class CommandPreviewGroupCache {
  private readonly entries = new Map<string, CommandPreviewGroupResult>();

  constructor(private readonly maxEntries = 64) {}

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  get(key: string): CommandPreviewGroupResult | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    this.entries.delete(key);
    this.entries.set(key, existing);
    return structuredClone(existing);
  }

  set(key: string, value: CommandPreviewGroupResult): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, structuredClone(value));
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

const groupCaches = new WeakMap<ServiceDeps, CommandPreviewGroupCache>();

export function groupPreviewCacheFor(deps: ServiceDeps): CommandPreviewGroupCache {
  let cache = groupCaches.get(deps);
  if (!cache) {
    cache = new CommandPreviewGroupCache();
    groupCaches.set(deps, cache);
  }
  return cache;
}


export function clearPreviewCachesFor(deps: ServiceDeps): void {
  previewCacheFor(deps).clear();
  groupPreviewCacheFor(deps).clear();
}
