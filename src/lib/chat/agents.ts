import { type AgentListItem } from "@/lib/agents";
import { readInventoryManifest as readManifest } from "@/lib/inventory-manifest";
import { runOpenClaw } from "@/lib/openclaw";

export type ChatAgent = { id: string; name: string; team: string | null; teamName: string | null; isDefault: boolean };

function isAgent(value: unknown): value is AgentListItem {
  if (!value || typeof value !== "object") return false;
  const a = value as Record<string, unknown>;
  return typeof a.id === "string" && a.id.trim().length > 0
    && (a.identityName === undefined || typeof a.identityName === "string")
    && (a.workspace === undefined || typeof a.workspace === "string")
    && (a.isDefault === undefined || typeof a.isDefault === "boolean");
}

/** A rejected derived snapshot is not an empty authoritative roster. */
export async function loadChatAgents(): Promise<ChatAgent[]> {
  const manifest = await readManifest();
  let inventory: unknown = manifest?.agents;
  if (!Array.isArray(inventory) || !inventory.length || !inventory.every(isAgent)) {
    // Match /api/agents: bypass the long-lived subprocess cache after the
    // manifest's freshness/config guard rejects a snapshot.
    const result = await runOpenClaw(["agents", "list", "--json"]);
    if (!result.ok) throw new Error("Agent discovery unavailable");
    inventory = JSON.parse(result.stdout) as unknown;
  }
  if (!Array.isArray(inventory) || !inventory.every(isAgent)) {
    throw new Error("Invalid agent inventory");
  }
  const recipeNames = new Map((manifest?.recipes ?? []).filter((r) => r.kind === "team").map((r) => [r.id, r.name]));
  return inventory.map((a: AgentListItem) => {
    const team = /\/workspace-([^/]+)(?:\/|$)/.exec(a.workspace ?? "")?.[1] ?? null;
    return {
      id: a.id,
      name: a.identityName ?? a.id,
      team,
      teamName: team ? (manifest?.teams[team]?.displayName ?? recipeNames.get(team) ?? team) : null,
      isDefault: a.isDefault === true,
    };
  });
}
