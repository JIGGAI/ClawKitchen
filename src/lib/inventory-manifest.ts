import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readManifest, isManifestStale, type KitchenManifest } from "./manifest";
import { runOpenClaw } from "./openclaw";

// Next compiles SSR and route handlers separately. Share ownership across those
// bundles, not just across imports within one module. No disk/TTL roster cache.
const key = Symbol.for("clawkitchen.inventory-refresh.v1");
type State = { pending?: Promise<boolean>; nextAttempt: number; invalidatedAt: number };
function state(): State {
  const root = globalThis as typeof globalThis & { [key]?: State };
  root[key] ??= { nextAttempt: 0, invalidatedAt: 0 };
  return root[key];
}

export function invalidateInventoryManifest(): void {
  state().invalidatedAt = Date.now();
  state().nextAttempt = 0;
}

/** Only metadata is time-stale. A changed inventory source must never be SWR. */
async function readUnchangedInventory(): Promise<KitchenManifest | null> {
  const manifest = await readManifest({ allowTimeStale: true });
  if (!manifest || !Array.isArray(manifest.agents) || !manifest.agents.length || !Array.isArray(manifest.recipes)) return null;
  const generated = Date.parse(manifest.generatedAt);
  if (generated <= state().invalidatedAt) return null;
  try {
    const configPath = path.join(os.homedir(), ".openclaw", "openclaw.json");
    const config = JSON.parse(await fs.readFile(configPath, "utf8")) as {
      agents?: { defaults?: { workspace?: string }; entries?: Record<string, unknown>; list?: { id?: string }[] };
      plugins?: { entries?: { recipes?: { config?: { workspaceRecipesDir?: string } } } };
    };
    const configuredIds = config.agents?.entries ? Object.keys(config.agents.entries)
      : config.agents?.list?.map((agent) => agent.id).filter((id): id is string => typeof id === "string");
    if (configuredIds && (configuredIds.length !== manifest.agents.length || configuredIds.some((id) => !manifest.agents.some((agent) => agent.id === id)))) return null;
    const workspace = config.agents?.defaults?.workspace;
    if (!workspace) return null;
    const directory = path.join(workspace, config.plugins?.entries?.recipes?.config?.workspaceRecipesDir ?? "recipes");
    try {
      if ((await fs.stat(directory)).mtimeMs > generated) return null;
      const names = await fs.readdir(directory);
      for (const name of names.filter((name) => name.endsWith(".md"))) {
        if ((await fs.stat(path.join(directory, name))).mtimeMs > generated) return null;
      }
    } catch (error) {
      // A missing custom directory is valid only for an inventory with no custom recipes.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || manifest.recipes.some((r) => r.source === "workspace")) return null;
    }
    // Detect config mutation during the source scan as well as before it.
    if ((await fs.stat(configPath)).mtimeMs > generated || generated <= state().invalidatedAt) return null;
    return manifest;
  } catch {
    return null;
  }
}

/** One supported regeneration across pages/API requests; failure is never cached as data. */
export function refreshInventoryManifest(): Promise<boolean> {
  const owner = state();
  if (owner.pending) return owner.pending;
  if (Date.now() < owner.nextAttempt) return Promise.resolve(false);
  const invalidatedAt = owner.invalidatedAt;
  const pending = Promise.resolve().then(async () => {
    try {
      const result = await runOpenClaw(["recipes", "kitchen-manifest"]);
      return result.ok;
    } catch {
      return false;
    } finally {
      if (owner.pending === pending) {
        owner.pending = undefined;
        // Request-driven, bounded refresh; do not continuously pay CLI startup
        // cost just because the operational metadata passed its 10s soft age.
        if (owner.invalidatedAt === invalidatedAt) owner.nextAttempt = Date.now() + 60_000;
      }
    }
  });
  owner.pending = pending;
  return pending;
}

export async function readInventoryManifest(): Promise<KitchenManifest | null> {
  const snapshot = await readUnchangedInventory();
  if (snapshot) {
    if (isManifestStale(snapshot)) void refreshInventoryManifest();
    return snapshot;
  }
  // Cold/mutated state: coalesce regeneration, then recheck source freshness.
  // Never serve the pre-deletion inventory while this is running.
  await refreshInventoryManifest();
  return readUnchangedInventory();
}

/** Test-only; never touches the real manifest or configuration. */
export function resetInventoryRefreshForTests(): void {
  const root = globalThis as typeof globalThis & { [key]?: State };
  delete root[key];
}
