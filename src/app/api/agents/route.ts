import { NextResponse } from "next/server";
import { type AgentListItem } from "@/lib/agents";
import { errorMessage } from "@/lib/errors";
import { runOpenClaw } from "@/lib/openclaw";
import { readInventoryManifest as readManifest } from "@/lib/inventory-manifest";

export async function GET() {
  try {
    // Fast path: read from manifest
    const manifest = await readManifest();
    if (manifest?.agents?.length) {
      return NextResponse.json({ agents: manifest.agents });
    }

    // Fallback: subprocess call
    const result = await runOpenClaw(["agents", "list", "--json"]);
    const { stdout, stderr } = result;
    if (!result.ok) throw new Error(stderr || "Agent discovery command failed");
    const agents = JSON.parse(stdout) as AgentListItem[];
    if (!Array.isArray(agents)) throw new Error("Agent discovery did not return an array");

    return NextResponse.json({ agents, stderr: stderr || undefined });
  } catch (err) {
    return NextResponse.json(
      {
        error: "Failed to list agents",
        message: errorMessage(err),
      },
      { status: 500 },
    );
  }
}
