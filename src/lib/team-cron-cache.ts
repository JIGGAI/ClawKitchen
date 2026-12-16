import fs from "node:fs/promises";
import path from "node:path";
import { readCronInventory } from "@/lib/cron-inventory";
import { getTeamWorkspaceDir, readOpenClawConfig } from "@/lib/paths";
import {
  buildIdToScopeMap,
  enrichJobsWithScope,
  getInstalledIdsForTeam,
} from "@/app/api/cron/helpers";

// Materialized snapshots are retained for compatibility/diagnostics, never used
// as the authority for a list request. Jobs can change outside Kitchen.
const CACHE_FILE = "cron-jobs-cache.json";

export type TeamCronCachePayload = {
  version: 1;
  cachedAt: string;
  teamId: string;
  jobs: unknown[];
  installedIds: string[];
  provenancePath: string;
};

async function cachePathFor(teamId: string): Promise<string> {
  const dir = await getTeamWorkspaceDir(teamId);
  return path.join(dir, "notes", CACHE_FILE);
}

const inflight = new Map<string, Promise<TeamCronCachePayload>>();

/**
 * Re-read provenance + shell out for the full cron list, filter to this team,
 * enrich, and write the cache file. Concurrent callers for the same team share
 * one in-flight refresh.
 */
export async function refreshTeamCronCache(teamId: string): Promise<TeamCronCachePayload> {
  const existing = inflight.get(teamId);
  if (existing) return existing;
  const promise = (async () => {
    try {
      const teamDir = await getTeamWorkspaceDir(teamId);
      const provenancePath = path.join(teamDir, "notes", "cron-jobs.json");
      const installedIds = await getInstalledIdsForTeam(provenancePath);

      const allJobs = await readCronInventory();
      const installed = new Set(installedIds);
      const filtered = allJobs.filter((job) => installed.has(job.id));

      const baseWorkspace = String(
        (await readOpenClawConfig()).agents?.defaults?.workspace ?? ""
      ).trim();
      const jobs: unknown[] =
        baseWorkspace && filtered.length
          ? enrichJobsWithScope(filtered, await buildIdToScopeMap(baseWorkspace))
          : filtered;

      const payload: TeamCronCachePayload = {
        version: 1,
        cachedAt: new Date().toISOString(),
        teamId,
        jobs,
        installedIds,
        provenancePath,
      };
      const p = await cachePathFor(teamId);
      // Cache persistence is opportunistic; a read-only workspace must not hide live jobs.
      try {
        await fs.mkdir(path.dirname(p), { recursive: true });
        await fs.writeFile(p, JSON.stringify(payload, null, 2), "utf8");
      } catch { /* The authoritative result remains usable. */ }
      return payload;
    } finally {
      inflight.delete(teamId);
    }
  })();
  inflight.set(teamId, promise);
  return promise;
}

/** Reconcile with the live scheduler even when a valid disk snapshot exists. */
export async function getTeamCronJobs(teamId: string): Promise<TeamCronCachePayload> {
  return refreshTeamCronCache(teamId);
}

async function listAllTeamIds(): Promise<string[]> {
  try {
    const baseWorkspace = String(
      (await readOpenClawConfig()).agents?.defaults?.workspace ?? ""
    ).trim();
    if (!baseWorkspace) return [];
    const baseHome = path.resolve(baseWorkspace, "..");
    const entries = await fs.readdir(baseHome, { withFileTypes: true });
    const ids: string[] = [];
    for (const ent of entries) {
      if (!ent.isDirectory() || !ent.name.startsWith("workspace-")) continue;
      const teamJsonPath = path.join(baseHome, ent.name, "team.json");
      try {
        await fs.stat(teamJsonPath);
      } catch {
        continue;
      }
      ids.push(ent.name.replace(/^workspace-/, ""));
    }
    return ids;
  } catch {
    return [];
  }
}

/**
 * Refresh every team's cron cache. Used by cron mutation routes after success
 * to update diagnostic snapshots. Fire-and-forget — callers should
 * NOT await; failures are swallowed.
 *
 * Each refresh shares the underlying `cron list --all --json` subprocess via
 * `readCronInventory`, so refreshing N teams costs ~one subprocess call total.
 */
export async function refreshAllTeamCronCaches(): Promise<void> {
  const ids = await listAllTeamIds();
  await Promise.all(ids.map((id) => refreshTeamCronCache(id).catch(() => {})));
}
