import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertSafeTeamId } from "@/lib/workspace-file-safety";
import { prepareTicketBoardRead, assertNoPendingTicketJournal, readStableTicket, readTicketLane, ticketVersion, BOARD_BUSY } from "@/lib/ticket-board-read";

export type TicketStage = "backlog" | "in-progress" | "testing" | "done";

const HIDDEN_TEAM_IDS = new Set(["attestations"]);

/** Kitchen exposes the personal workspace (agents.defaults.workspace) as team "main". */
export const MAIN_TEAM_ID = "main";

export interface TicketSummary {
  teamId: string;
  number: number;
  id: string;
  title: string;
  owner: string | null;
  stage: TicketStage;
  file: string;
  updatedAt: string; // ISO
  ageHours: number;
}


function isPathLike(s: string) {
  return s.includes("/") || s.includes("\\");
}

/**
 * The personal workspace: agents.defaults.workspace from ~/.openclaw/openclaw.json,
 * or ~/.openclaw/workspace when the config is missing or does not set it.
 *
 * Synchronous on purpose: teamWorkspace() is called from synchronous helpers such
 * as stageDir(), and the config is one small JSON file.
 */
export function mainWorkspace(): string {
  const home = os.homedir();
  try {
    const raw = fsSync.readFileSync(path.join(home, ".openclaw", "openclaw.json"), "utf8");
    const cfg = JSON.parse(raw) as { agents?: { defaults?: { workspace?: string } } };
    const ws = cfg.agents?.defaults?.workspace;
    if (typeof ws === "string" && ws.trim()) return path.resolve(ws.trim());
  } catch {
    // No config or unreadable config: fall back to the conventional location.
  }
  return path.join(home, ".openclaw", "workspace");
}

export function teamWorkspace(teamId: string) {
  assertSafeTeamId(teamId);
  // "main" is not a ~/.openclaw/workspace-main folder; it is the personal workspace.
  // The tickets board already read it from there, but the ticket page and the
  // assign/move routes resolved it here and reported "Ticket not found".
  if (teamId === MAIN_TEAM_ID) return mainWorkspace();
  return path.join(os.homedir(), ".openclaw", `workspace-${teamId}`);
}

/**
 * Back-compat helper for older non-team-scoped code paths.
 * Prefer passing explicit teamId into APIs instead.
 */
export function getTeamWorkspaceDir(teamId?: string): string {
  if (teamId) return teamWorkspace(teamId);
  const envTeam = process.env.CK_TEAM_ID;
  if (!envTeam && !process.env.CK_TEAM_WORKSPACE_DIR) {
    throw new Error("No team specified. Pass a teamId or set CK_TEAM_ID / CK_TEAM_WORKSPACE_DIR.");
  }
  return process.env.CK_TEAM_WORKSPACE_DIR ?? teamWorkspace(envTeam!);
}

export function stageDir(stage: TicketStage, teamIdOrDir: string) {
  const map: Record<TicketStage, string> = {
    backlog: "work/backlog",
    "in-progress": "work/in-progress",
    testing: "work/testing",
    done: "work/done",
  };

  const base = isPathLike(teamIdOrDir) ? teamIdOrDir : teamWorkspace(teamIdOrDir);
  return path.join(base, map[stage]);
}

export function parseTitle(md: string) {
  // Ticket markdown files typically start with: # 0033-some-slug
  const firstLine = md.split("\n")[0] ?? "";
  const header = firstLine.startsWith("# ") ? firstLine.slice(2).trim() : "";

  // If header is like: "<id> <title...>" keep the explicit title portion.
  const firstSpace = header.indexOf(" ");
  if (firstSpace > 0) {
    const afterSpace = header.slice(firstSpace + 1).trim();
    if (afterSpace) return afterSpace;
  }

  // Otherwise derive from the slug: strip leading number + hyphen, then de-kebab.
  const derivedRaw = header
    .replace(/^\d{4,}-/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const ACRONYMS = new Set(["api", "cli", "ui", "ux", "gpu", "cpu", "npm", "pr", "ci", "cd", "json", "yaml", "md"]);
  const titleCase = (s: string) =>
    s
      .split(" ")
      .filter(Boolean)
      .map((w) => {
        const lower = w.toLowerCase();
        if (ACRONYMS.has(lower)) return w.toUpperCase();
        if (lower.startsWith("v") && /^\d/.test(lower.slice(1))) return w; // version-like
        if (/^[\d.]+$/.test(w)) return w; // numbers/semver
        return w.slice(0, 1).toUpperCase() + w.slice(1);
      })
      .join(" ");

  const derived = derivedRaw ? titleCase(derivedRaw) : "";

  if (derived) return derived;
  return header || "(untitled)";
}

function parseField(md: string, field: string): string | null {
  const re = new RegExp(`^${field}:[ \\t]*(.*)$`, "mi");
  const m = md.match(re);
  return m?.[1]?.trim() || null;
}

export function parseNumberFromFilename(filename: string): number | null {
  const m = filename.match(/^(\d{4,})-[a-zA-Z0-9][a-zA-Z0-9._-]*\.md$/);
  if (!m) return null;
  const number = Number(m[1]);
  return Number.isSafeInteger(number) ? number : null;
}

function teamIdFromTeamDir(teamDir: string): string {
  if (path.resolve(teamDir) === mainWorkspace()) return MAIN_TEAM_ID;
  const base = path.basename(teamDir);
  if (base === "workspace") return MAIN_TEAM_ID;
  if (base.startsWith("workspace-")) return base.slice("workspace-".length);
  return base;
}

export async function discoverTeamIds(): Promise<string[]> {
  // Convention: ~/.openclaw/workspace-<teamId>
  const root = path.join(os.homedir(), ".openclaw");
  let entries: string[] = [];
  try {
    entries = await fs.readdir(root);
  } catch {
    return [];
  }

  const teamIds = entries
    .filter((e) => e.startsWith("workspace-"))
    .map((e) => e.slice("workspace-".length))
    .filter((id) => Boolean(id) && id !== "workspace" && !HIDDEN_TEAM_IDS.has(id));

  // Also include personal workspace scope.
  teamIds.push(MAIN_TEAM_ID);

  return Array.from(new Set(teamIds)).sort();
}

/**
 * List tickets for a specific team (recommended).
 * - listTickets("my-team")
 * - listTickets(teamWorkspaceDir)
 */
export async function listTickets(teamIdOrDir: string): Promise<TicketSummary[]> {
  const teamId = isPathLike(teamIdOrDir) ? teamIdFromTeamDir(teamIdOrDir) : teamIdOrDir;
  const stages: TicketStage[] = ["backlog", "in-progress", "testing", "done"];
  const all: TicketSummary[] = [];
  const root = isPathLike(teamIdOrDir) ? path.resolve(teamIdOrDir) : teamWorkspace(teamIdOrDir);
  await prepareTicketBoardRead(root);
  const lanes = new Map<string, string>();
  const versions = new Map<string, string>();
  const numbers = new Set<number>();

  for (const stage of stages) {
    const dir = stageDir(stage, root);
    const files = await readTicketLane(dir);
    lanes.set(dir, JSON.stringify(files));

    for (const f of files) {
      if (!f.endsWith(".md")) continue;
      const number = parseNumberFromFilename(f);
      if (number == null) continue;
      if (numbers.has(number)) throw new Error("Duplicate canonical ticket number; reconcile the board before reading");
      numbers.add(number);

      const file = path.join(stageDir(stage, teamIdOrDir), f);
      const { markdown: md, stat } = await readStableTicket(file);
      versions.set(file, ticketVersion(stat));

      const title = parseTitle(md);
      const owner = parseField(md, "Owner");
      const updatedAt = stat.mtime.toISOString();
      const ageHours = (Date.now() - stat.mtimeMs) / (1000 * 60 * 60);

      all.push({
        teamId,
        number,
        id: f.replace(/\.md$/, ""),
        title,
        owner,
        stage,
        file,
        updatedAt,
        ageHours,
      });
    }
  }

  await assertNoPendingTicketJournal(root);
  for (const [dir, names] of lanes) {
    if (JSON.stringify(await readTicketLane(dir)) !== names) throw new Error(BOARD_BUSY);
  }
  for (const [file, version] of versions) {
    if (ticketVersion(await fs.stat(file)) !== version) throw new Error(BOARD_BUSY);
  }
  await assertNoPendingTicketJournal(root);
  all.sort((a, b) => a.number - b.number);
  return all;
}

/**
 * List tickets across all discovered teams (used for /tickets?team=all).
 */
export async function listAllTeamsTickets(): Promise<TicketSummary[]> {
  const teamIds = await discoverTeamIds();
  const all: TicketSummary[] = [];

  for (const teamId of teamIds) {
    all.push(...(await listTickets(teamId)));
  }

  all.sort((a, b) => (a.teamId === b.teamId ? a.number - b.number : a.teamId.localeCompare(b.teamId)));
  return all;
}

/**
 * Back-compat helper used by some API routes.
 */
export async function getTicketByIdOrNumber(ticketIdOrNumber: string, teamIdOrDir: string) {
  const tickets = await listTickets(teamIdOrDir);
  const normalized = ticketIdOrNumber.trim();

  const byNumber = normalized.match(/^\d+$/) ? tickets.find((t) => t.number === Number(normalized)) : null;
  const byId = tickets.find((t) => t.id === normalized);
  return byId ?? byNumber ?? null;
}

export async function resolveTicket(teamId: string, ticketIdOrNumber: string): Promise<TicketSummary | null> {
  return getTicketByIdOrNumber(ticketIdOrNumber, teamId);
}

/**
 * getTicketMarkdown(teamId, ticketIdOrNumber)
 */
export async function getTicketMarkdown(
  teamId: string,
  ticketIdOrNumber: string,
): Promise<{ teamId: string; id: string; file: string; markdown: string; owner: string | null; stage: TicketStage } | null> {
  const hit = await getTicketByIdOrNumber(ticketIdOrNumber, teamId);
  if (!hit) return null;

  const root = teamWorkspace(teamId);
  await assertNoPendingTicketJournal(root);
  const { markdown } = await readStableTicket(hit.file);
  await assertNoPendingTicketJournal(root);
  return {
    teamId: hit.teamId,
    id: hit.id,
    file: hit.file,
    markdown,
    owner: parseField(markdown, "Owner"),
    stage: hit.stage,
  };
}
