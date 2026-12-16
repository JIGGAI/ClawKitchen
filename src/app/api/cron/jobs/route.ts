import { NextResponse } from "next/server";
import { readCronInventory } from "@/lib/cron-inventory";
import { readOpenClawConfig } from "@/lib/paths";
import { errorMessage } from "@/lib/errors";
import { buildIdToScopeMap, enrichJobsWithScope } from "../helpers";
import {
  getTeamCronJobs,
  refreshTeamCronCache,
} from "@/lib/team-cron-cache";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const teamId = String(url.searchParams.get("teamId") ?? "").trim();
    const force = url.searchParams.get("refresh") === "1";

    if (teamId) {
      // Always reconcile provenance against the current owner-facing inventory.
      const payload = force ? await refreshTeamCronCache(teamId) : await getTeamCronJobs(teamId);
      return NextResponse.json({
        ok: true,
        jobs: payload.jobs,
        teamId,
        provenancePath: payload.provenancePath,
        installedIds: payload.installedIds,
        cachedAt: payload.cachedAt,
      });
    }

    const allJobs = await readCronInventory();

    const baseWorkspace = String(
      (await readOpenClawConfig()).agents?.defaults?.workspace ?? ""
    ).trim();
    const idToScope = baseWorkspace ? await buildIdToScopeMap(baseWorkspace) : new Map();

    return NextResponse.json({ ok: true, jobs: enrichJobsWithScope(allJobs, idToScope) });
  } catch (e: unknown) {
    const msg = errorMessage(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
