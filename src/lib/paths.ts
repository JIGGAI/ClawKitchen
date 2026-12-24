import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertSafeTeamId } from "@/lib/workspace-file-safety";

type OpenClawConfig = {
  agents?: { defaults?: { workspace?: string } };
  gateway?: { port?: number; auth?: { token?: string } };
  tools?: {
    agentToAgent?: {
      enabled?: boolean;
      allow?: string[];
    };
  };
  plugins?: {
    installs?: { recipes?: { installPath?: string; sourcePath?: string } };
    load?: { paths?: string[] };
  };
  // OpenClaw message routing bindings (used for HITL approvals, etc.)
  bindings?: unknown[];
};

export async function readOpenClawConfig(): Promise<OpenClawConfig> {
  const p = path.join(os.homedir(), ".openclaw", "openclaw.json");
  const text = await fs.readFile(p, "utf8");
  return JSON.parse(text) as OpenClawConfig;
}

export async function getWorkspaceDir() {
  const cfg = await readOpenClawConfig();
  const ws = cfg.agents?.defaults?.workspace;
  if (!ws) throw new Error("agents.defaults.workspace is not set in ~/.openclaw/openclaw.json");
  return ws;
}

export async function getWorkspaceRecipesDir() {
  const ws = await getWorkspaceDir();
  return path.join(ws, "recipes");
}

export async function getWorkspaceGoalsDir() {
  const ws = await getWorkspaceDir();

  // Back-compat: some installs keep goals at <workspace>/goals.
  // Prefer that when present, otherwise fall back to <workspace>/notes/goals.
  const direct = path.join(ws, "goals");
  try {
    const st = await fs.stat(direct);
    if (st.isDirectory()) return direct;
  } catch {
    // ignore
  }

  return path.join(ws, "notes", "goals");
}

export async function getTeamWorkspaceDir(teamId: string) {
  assertSafeTeamId(teamId);
  const home = os.homedir();
  if (!home) throw new Error("Could not resolve home directory");
  return path.join(home, ".openclaw", `workspace-${teamId}`);
}

/** Team workspace dir derived from agents.defaults.workspace (sibling: .. / workspace-{teamId}) */
export function teamDirFromBaseWorkspace(baseWorkspace: string, teamId: string) {
  assertSafeTeamId(teamId);
  // Special-case: treat "main" as the personal workspace (agents.defaults.workspace).
  // This lets Kitchen expose a selectable "main" scope without creating a separate
  // ~/.openclaw/workspace-main folder.
  if (teamId === "main") return path.resolve(baseWorkspace);
  return path.resolve(baseWorkspace, "..", `workspace-${teamId}`);
}

/** Rejects path traversal and empty names; returns normalized name. */
export function assertSafeRelativeFileName(name: string): string {
  const n = name.replace(/\\/g, "/");
  if (!n || n.startsWith("/") || n.includes("..")) throw new Error("Invalid file name");
  return n;
}

export async function getBuiltinRecipesDir() {
  const cfg = await readOpenClawConfig();
  const p =
    cfg.plugins?.installs?.recipes?.installPath ||
    cfg.plugins?.installs?.recipes?.sourcePath ||
    cfg.plugins?.load?.paths?.[0];
  if (!p) throw new Error("Could not determine recipes plugin install path from ~/.openclaw/openclaw.json");
  return path.join(p, "recipes", "default");
}
