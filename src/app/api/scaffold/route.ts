import { invalidateOpenClawCache } from "@/lib/openclaw-cache";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { runOpenClaw } from "@/lib/openclaw";
import { buildScaffoldArgs } from "@/lib/scaffold";
import {
  parseInventoryIds,
  unavailablePreflight,
  validateAgentId,
  validateTeamId,
  persistTeamProvenance,
  persistAgentProvenance,
} from "./helpers";

type ReqBody = Parameters<typeof buildScaffoldArgs>[0] & {
  cronInstallChoice?: "yes" | "no";
  allowExisting?: boolean;
};

const asString = (v: unknown) => {
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return new TextDecoder().decode(v);
  if (v && typeof (v as { toString?: unknown }).toString === "function") return String(v);
  return "";
};

function sha256(text: string) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

async function getRecipeIds(): Promise<Set<string> | null> {
  try {
    const recipesRes = await runOpenClaw(["recipes", "list"]);
    if (!recipesRes.ok) return null;
    return new Set(parseInventoryIds(recipesRes.stdout));
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const body = (await req.json()) as ReqBody;

  let recipeHash: string | null = null;
  try {
    const shown = await runOpenClaw(["recipes", "show", body.recipeId]);
    if (shown.ok) recipeHash = sha256(shown.stdout);
  } catch {
    // ignore
  }

  const args = buildScaffoldArgs(body, { allowExisting: body.allowExisting });
  if (body.cronInstallChoice !== undefined) {
    if (body.cronInstallChoice !== "yes" && body.cronInstallChoice !== "no") {
      return NextResponse.json({ ok: false, error: "cronInstallChoice must be yes|no" }, { status: 400 });
    }
    // Recipes >=0.5.6 rejects invalid choices before provisioning; no global config writes.
    args.push("--cron-installation", body.cronInstallChoice === "yes" ? "on" : "off");
  }

  try {
    if (!body.overwrite && !body.allowExisting) {
      const recipeIds = await getRecipeIds();
      if (recipeIds === null) return unavailablePreflight();
      if (body.kind === "agent") {
        const agentId = String(body.agentId ?? "").trim();
        const err = await validateAgentId(agentId, recipeIds);
        if (err) return err;
      } else {
        const teamId = String(body.teamId ?? "").trim();
        const err = await validateTeamId(teamId, recipeIds);
        if (err) return err;
      }
    }

    const result = await runOpenClaw(args, { signal: req.signal }).finally(() => {
      // Even a failed command can have written agents/recipes or removed cron jobs.
      invalidateOpenClawCache(["agents", "list"], ["recipes", "list"], ["cron"]);
    });
    const { stdout, stderr } = result;
    let reportedFailure = false;
    try {
      const payload = JSON.parse(stdout) as { ok?: boolean } | null;
      reportedFailure = payload?.ok === false;
    } catch {
      // Older Recipes versions may emit non-JSON success output.
    }
    if (!result.ok || reportedFailure) {
      return NextResponse.json({
        ok: false, args, stdout, stderr, exitCode: result.exitCode,
        error: stderr.trim() || "Scaffold command failed",
        recovery: "Provisioning may have partially completed. Inspect the existing workspace, agents and cron jobs before retrying; do not overwrite or delete them automatically.",
      }, { status: 500 });
    }

    if (body.kind === "team") {
      const teamId = String(body.teamId ?? "").trim();
      if (teamId) await persistTeamProvenance(teamId, body.recipeId, recipeHash);
    }

    if (body.kind === "agent") {
      const agentId = String(body.agentId ?? "").trim();
      if (agentId) await persistAgentProvenance(agentId, body.recipeId, recipeHash);
    }

    return NextResponse.json({ ok: true, args, stdout, stderr });
  } catch (e: unknown) {
    const err = e as { message?: string; stdout?: unknown; stderr?: unknown };
    return NextResponse.json(
      {
        ok: false,
        args,
        error: err?.message ?? String(e),
        stdout: asString(err?.stdout),
        stderr: asString(err?.stderr),
      },
      { status: 500 }
    );
  }
}
