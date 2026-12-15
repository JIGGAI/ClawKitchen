/** Client-side scaffold API. Shared by RecipeEditor and recipes-client. */

export type ScaffoldTeamBody = {
  kind: "team";
  recipeId: string;
  teamId: string;
  cronInstallChoice?: "yes" | "no";
};

export type ScaffoldAgentBody = {
  kind: "agent";
  recipeId: string;
  agentId: string;
  name?: string;
};

export async function fetchScaffold(
  body: ScaffoldTeamBody | ScaffoldAgentBody
): Promise<{ res: Response; json: unknown }> {
  const res = await fetch("/api/scaffold", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...body,
      applyConfig: true,
      overwrite: false,
    }),
  });
  const json = await res.json();
  return { res, json };
}

export function scaffoldErrorMessage(json: unknown, fallback: string): string {
  const body = json as { error?: string; recovery?: string } | null;
  return [body?.error || fallback, body?.recovery].filter(Boolean).join(" ");
}

export function scaffoldAgentIds(json: unknown): string[] {
  try {
    const body = json as { stdout?: string };
    const result = JSON.parse(body.stdout || "{}") as { agents?: Array<{ agentId?: string }> };
    return Array.isArray(result.agents) ? result.agents.map(a => a.agentId).filter((id): id is string => typeof id === "string" && Boolean(id)) : [];
  } catch { return []; }
}
