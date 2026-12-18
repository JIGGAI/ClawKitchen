import { readInventoryManifest } from "@/lib/inventory-manifest";
import { type AgentManifestEntry, type KitchenManifest } from "@/lib/manifest";
import { runOpenClaw } from "@/lib/openclaw";
import { listLocalTeamIds } from "@/lib/teams";
import { teamSummaries, type TeamSummary } from "./activity";

export type DashboardInventory = {
  manifest: KitchenManifest | null;
  agents: AgentManifestEntry[] | null;
  teams: TeamSummary[] | null;
  teamIds: string[];
  inventoryError: string | null;
};

function validAgents(value: unknown): value is AgentManifestEntry[] {
  return Array.isArray(value) && value.every((a) => a && typeof a.id === "string" && a.id.trim()
    && (a.identityName === undefined || typeof a.identityName === "string")
    && (a.workspace === undefined || typeof a.workspace === "string"));
}

async function discoverAgents(): Promise<AgentManifestEntry[]> {
  // Do not replay a cached roster after a deletion/config invalidation.
  const result = await runOpenClaw(["agents", "list", "--json"]);
  if (!result.ok) throw new Error("Agent discovery unavailable");
  const agents: unknown = JSON.parse(result.stdout);
  if (!validAgents(agents)) throw new Error("Invalid agent inventory");
  return agents;
}

export async function loadDashboardInventory(): Promise<DashboardInventory> {
  const manifest = await readInventoryManifest().catch(() => null);
  if (manifest && validAgents(manifest.agents)) {
    try {
      const teams = teamSummaries(manifest);
      return { manifest, agents: manifest.agents, teams, teamIds: Object.keys(manifest.teams), inventoryError: null };
    } catch {
      // Malformed derived metadata must not prevent authoritative discovery.
    }
  }
  const [agentResult, teamResult] = await Promise.allSettled([
    discoverAgents(), listLocalTeamIds({ strict: true }),
  ]);
  const agents = agentResult.status === "fulfilled" ? agentResult.value : null;
  const teamIds = teamResult.status === "fulfilled" ? teamResult.value : [];
  const teams = teamResult.status === "fulfilled" && agents ? teamIds
    .filter((id) => id !== "main")
    .map((id): TeamSummary => {
      const members = agents.filter((a) => /\/workspace-([^/]+)(?:\/|$)/.exec(a.workspace ?? "")?.[1] === id)
        .map((a) => ({ id: a.id, name: a.identityName ?? a.id }));
      return { id, name: id, agents: members, lead: members.some((a) => a.id === id + "-lead") ? id + "-lead" : null,
        missingRoles: [], tickets: null };
    }) : null;
  return { manifest: null, agents, teams, teamIds,
    inventoryError: agents === null || teamResult.status === "rejected"
      ? "Team or agent discovery is unavailable. Reload to retry; an unavailable inventory does not mean it is empty." : null };
}
