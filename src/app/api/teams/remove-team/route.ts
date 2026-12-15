import { invalidateOpenClawCache } from "@/lib/openclaw-cache";
import { NextResponse } from "next/server";
import { runOpenClaw } from "@/lib/openclaw";
import { findRecipeById } from "@/lib/recipes";

const recovery = "Partial removal may have happened. Inspect workspace, agents and cron jobs before retrying.";
function failure(error: string, details: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error: error + " " + recovery, recovery, ...details }, { status: 500 });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { teamId?: string; includeAmbiguous?: boolean };
  const teamId = String(body.teamId ?? "").trim();
  if (!teamId) return NextResponse.json({ ok: false, error: "teamId is required" }, { status: 400 });
  if (["main", "development-team"].includes(teamId.toLowerCase())) {
    return NextResponse.json({ ok: false, error: "Refusing to remove protected team: " + teamId }, { status: 403 });
  }
  if (typeof body.teamId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(teamId)) {
    return NextResponse.json({ ok: false, error: "teamId must be a lowercase alphanumeric slug" }, { status: 400 });
  }
  try {
    const match = await findRecipeById(teamId);
    if (match?.kind === "team" && match.source === "builtin") {
      return NextResponse.json({ ok: false, error: "Refusing to delete builtin team: " + teamId + ". Clone to a custom team first." }, { status: 403 });
    }
    const args = ["recipes", "remove-team", "--team-id", teamId, "--yes", "--json"];
    if (body.includeAmbiguous) args.push("--include-ambiguous");
    const res = await runOpenClaw(args, { signal: req.signal }).finally(() => {
      // A failed command may still have removed jobs or changed configuration.
      invalidateOpenClawCache(["agents", "list"], ["recipes", "list"], ["cron"]);
    });
    const diagnostics = { stdout: res.stdout, stderr: res.stderr };
    if (!res.ok) return failure(res.stderr.trim() || "Team removal command failed", diagnostics);
    let parsed: unknown;
    try { parsed = JSON.parse(res.stdout); } catch { return failure("Removal returned invalid JSON.", diagnostics); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !("ok" in parsed && parsed.ok === true)) {
      return failure("Team removal did not complete.", { ...diagnostics, result: parsed });
    }
    return NextResponse.json({ ok: true, result: parsed, stderr: res.stderr });
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
}
