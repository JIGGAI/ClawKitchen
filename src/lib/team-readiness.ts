/** Read-only probes; never replay provisioning or restart the gateway. */
export async function isTeamPageReady(teamId: string, expectedIds: string[], signal?: AbortSignal): Promise<boolean> {
  if (!expectedIds.length) return false;
  const options = { cache: "no-store" as const, signal };
  const [recipesRes, metaRes, agentsRes] = await Promise.all([
    fetch("/api/recipes", options),
    fetch("/api/teams/meta?teamId=" + encodeURIComponent(teamId), options),
    fetch("/api/agents", options),
  ]);
  if (!recipesRes.ok || !metaRes.ok || !agentsRes.ok) return false;
  const recipes = await recipesRes.json() as { recipes?: Array<{ id?: string; kind?: string }> };
  const meta = await metaRes.json() as { ok?: boolean; missing?: boolean };
  const agents = await agentsRes.json() as { agents?: Array<{ id?: string }> };
  const actual = new Set(Array.isArray(agents.agents) ? agents.agents.map(a => a.id) : []);
  return Boolean(Array.isArray(recipes.recipes) && recipes.recipes.some(r => r.id === teamId && r.kind === "team") && meta.ok && !meta.missing && expectedIds.every(id => actual.has(id)));
}

export async function waitForTeamPageReady(teamId: string, expectedIds: string[], timeoutMs = 60000): Promise<void> {
  const controller = new AbortController();
  const deadline = Date.now() + timeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    while (!controller.signal.aborted && expectedIds.length && Date.now() < deadline) {
      try { if (await isTeamPageReady(teamId, expectedIds, controller.signal)) return; } catch { /* transient reload/read failure */ }
      const remaining = deadline - Date.now();
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.min(500, remaining)));
    }
  } finally { clearTimeout(timer); }
  throw new Error("Team provisioning returned, but discovery is not ready. Inspect the existing team before retrying; do not recreate or overwrite it.");
}
